<template>
  <div class="sd">
    <!-- L0 巡检上下文条：日期 / 新鲜度 / 站点筛选 / 手动刷新 -->
    <header class="sd-ctx">
      <div class="sd-ctx-left">
        <div class="sd-title-row">
          <h1 class="sd-title">标准达成</h1>
          <span class="sd-chip sd-chip-brand num">{{ todayYmd }}</span>
          <span class="sd-chip sd-chip-neutral">全天达标口径</span>
        </div>
        <div class="sd-ctx-sub">
          <span class="sd-live" :class="liveClass">
            <i class="sd-live-dot" aria-hidden="true"></i>{{ statusText }}
          </span>
          <span class="num">{{ contextMeta }}</span>
        </div>
      </div>
      <div class="sd-ctx-tools">
        <el-select
          v-model="teamSel" size="small" filterable class="sd-site-sel"
          placeholder="全部站点" aria-label="站点筛选" @change="onTeamChange"
        >
          <el-option label="全部站点" value="__all__" />
          <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="t.id" />
        </el-select>
        <el-button
          v-perm="'data:refresh'" type="primary" size="small"
          :loading="refreshing" :disabled="refreshing || cooldown > 0"
          :title="cooldown > 0 ? `刷新过于频繁，请等待 ${cooldown} 秒（与后端限时一致）` : ''"
          @click="onRefresh"
        >
          <el-icon><Refresh /></el-icon>
          <span v-if="refreshing">刷新中…</span>
          <span v-else-if="cooldown > 0">请等待 <span class="num">{{ cooldown }}</span>s</span>
          <span v-else>刷新数据</span>
        </el-button>
      </div>
    </header>

    <!-- 错误显式暴露：常驻、不可关闭，逐条给出来源/原文与重试入口 -->
    <div v-if="errors.length" class="sd-alerts" role="alert" aria-live="assertive">
      <el-alert v-for="e in errors" :key="e.key" type="error" :closable="false" show-icon class="sd-alert">
        <template #title>{{ e.scope }}：{{ e.message }}</template>
        <template #default>
          <button type="button" class="sd-retry" @click="retryScope(e.key)">重试</button>
        </template>
      </el-alert>
    </div>

    <!-- 数据状态提示：待刷新 / 未配置 / 数据说明 / 过期 / 刷新成功，全部明文展示 -->
    <div v-if="notices.length" class="sd-alerts">
      <el-alert
        v-for="n in notices" :key="n.key" :type="n.type" :closable="false" show-icon
        class="sd-alert"
      >
        <template #title>{{ n.text }}</template>
        <template v-if="n.retry" #default>
          <button type="button" class="sd-retry" @click="retryScope(n.retry)">{{ n.retryLabel || '立即刷新' }}</button>
        </template>
      </el-alert>
    </div>

    <!-- 首屏骨架：避免数据到达前布局跳动，不遮挡上方错误横幅 -->
    <div v-if="loading && !loadedOnce" class="sd-skeleton" aria-busy="true">
      <div class="sd-sk-row"><span v-for="i in 4" :key="i" class="sd-sk-card"></span></div>
      <div class="sd-sk-panel"></div>
    </div>

    <template v-else>
      <!-- L1 结论区：达成率主卡 + 三项关键派生指标，均由合计行按原口径换算 -->
      <section class="sd-hero" aria-label="标准达成总览">
        <article class="sd-kpi sd-kpi-main">
          <div class="sd-kpi-head">
            <span class="sd-kpi-label">达成率</span>
            <span class="sd-tone" :class="heroTone">{{ heroBadge }}</span>
          </div>
          <div class="sd-kpi-val num">{{ fmtPct(total.achieved_rate) }}</div>
          <div class="sd-bar">
            <i :style="{ width: clampRate(total.achieved_rate) + '%', background: heroBarColor }"></i>
          </div>
          <div class="sd-kpi-foot num">
            <span>达标 {{ fmtInt(total.achieved_num) }} / 天应排 {{ fmtInt(total.scale_target) }} 人</span>
            <span v-if="heroBounds">门槛 {{ fmtPct(heroBounds.threshold) }} · 封顶 {{ fmtPct(heroBounds.cap) }}</span>
            <span v-else>门槛/封顶未配置</span>
          </div>
        </article>
        <article class="sd-kpi">
          <div class="sd-kpi-head"><span class="sd-kpi-label">排班满足率</span></div>
          <div class="sd-kpi-val num">{{ fmtPct(total.schedule_rate) }}</div>
          <div class="sd-kpi-foot num">
            <span>排班 {{ fmtInt(total.scheduled_num) }} 人</span>
            <span>天应排 {{ fmtInt(total.scale_target) }} 人</span>
          </div>
        </article>
        <article class="sd-kpi">
          <div class="sd-kpi-head"><span class="sd-kpi-label">总预计达成率</span></div>
          <div class="sd-kpi-val num">{{ fmtPct(total.expected_achievable_rate) }}</div>
          <div class="sd-kpi-foot num">
            <span>总预计达成 {{ fmtInt(total.expected_achievable_num) }} 人</span>
            <span>{{ expectedDeltaText }}</span>
          </div>
        </article>
        <article class="sd-kpi" :class="{ 'is-risk': heroGap > 0 }">
          <div class="sd-kpi-head">
            <span class="sd-kpi-label">{{ total.threshold_count != null ? '距门槛缺口' : '距天应排缺口' }}</span>
            <span class="sd-tone" :class="heroGap > 0 ? 'is-warn' : 'is-ok'">{{ heroGap > 0 ? '待补齐' : '已补齐' }}</span>
          </div>
          <div class="sd-kpi-val num" :class="{ 'is-bad': heroGap > 0 }">{{ fmtInt(heroGap) }}<small>人</small></div>
          <div class="sd-kpi-foot num">
            <span>门槛 {{ total.threshold_count == null ? '—' : fmtInt(total.threshold_count) }} 人</span>
            <span>封顶 {{ total.cap_count == null ? '—' : fmtInt(total.cap_count) }} 人</span>
          </div>
        </article>
      </section>

      <!-- 工具栏：视图切换 + 总览快筛 -->
      <div class="sd-toolbar">
        <el-segmented v-model="tab" size="small" :options="VIEW_OPTIONS" class="sd-seg" />
        <div v-if="tab === 'overview'" class="sd-tools">
          <label class="sd-chk"><input type="checkbox" v-model="onlyRisk"> 仅看低于门槛</label>
          <el-select v-model="overviewSortBy" size="small" class="sd-sort" aria-label="站点排序">
            <el-option v-for="o in OVERVIEW_SORTS" :key="o.value" :label="o.label" :value="o.value" />
          </el-select>
        </div>
        <div v-else-if="tab === 'rider'" class="sd-tools sd-filter">
          <el-input v-model="riderFilter" clearable placeholder="筛选骑手姓名" size="small" class="sd-filter-name">
            <template #prefix><el-icon><Search /></el-icon></template>
          </el-input>
          <el-select :model-value="riderStdFilter" multiple collapse-tags collapse-tags-tooltip clearable placeholder="全部达成标准" size="small" class="sd-filter-std" @change="onStdChange">
            <el-option label="全部" :value="ALL_SENTINEL" />
            <el-option v-for="s in riderStdOptions" :key="s" :label="s" :value="s" />
          </el-select>
          <el-select :model-value="riderOnlineFilter" multiple collapse-tags collapse-tags-tooltip clearable placeholder="在线状态" size="small" class="sd-filter-online" @change="onOnlineChange">
            <el-option v-for="o in riderOnlineOptions" :key="o.value" :label="o.label" :value="o.value" />
          </el-select>
          <el-popover placement="bottom-end" :width="280" trigger="click">
            <template #reference>
              <el-button size="small"><el-icon><Setting /></el-icon> 列设置</el-button>
            </template>
            <div class="col-set">
              <div v-for="g in COL_GROUPS" :key="g.name" class="col-set-group">
                <div class="col-set-gname">{{ g.name }}</div>
                <el-checkbox v-for="c in g.cols" :key="c.prop" v-model="colVis[c.prop]" size="small">{{ c.label }}</el-checkbox>
              </div>
              <div class="col-set-tip">「骑手ID / 姓名」为固定定位列；「所属站点」始终显示但可横向滚动</div>
            </div>
          </el-popover>
          <button v-if="hasRiderFilter" type="button" class="sd-link" @click="resetRiderFilters">重置筛选</button>
        </div>
      </div>

      <!-- 视图一：站点总览（异常站点置顶 + 单站诊断） -->
      <div v-if="tab === 'overview'" class="sd-board">
        <section class="sd-panel" aria-label="站点达标列表">
          <header class="sd-panel-hd">
            <h2 class="sd-panel-title">站点达标列表</h2>
            <span class="sd-chip sd-chip-neutral num">{{ filteredOverview.length }} / {{ rows.length }} 个站点</span>
          </header>
          <div v-if="filteredOverview.length" class="sd-st-list">
            <div
              v-for="r in filteredOverview" :key="r.team_id"
              class="sd-st-row"
              :class="{
                'is-risk': isBelowThreshold(r),
                'is-sel': selectedRow && String(selectedRow.team_id) === String(r.team_id),
              }"
              role="button" tabindex="0"
              :aria-selected="selectedRow && String(selectedRow.team_id) === String(r.team_id)"
              @click="selectRow(r)" @keydown.enter.prevent="selectRow(r)" @keydown.space.prevent="selectRow(r)"
            >
              <span class="sd-st-name" :title="r.team_name">{{ r.team_name }}</span>
              <div class="sd-st-prog">
                <div class="sd-bar"><i :style="{ width: clampRate(r.achieved_rate) + '%', background: rateColor(r, 'achieved_rate') }"></i></div>
                <span class="sd-st-meta num">{{ fmtInt(r.achieved_num) }}/{{ fmtInt(r.scale_target) }} 人 · 排班 {{ fmtPct(r.schedule_rate) }}</span>
              </div>
              <b class="sd-st-rate num" :style="{ color: rateColor(r, 'achieved_rate') }">{{ fmtPct(r.achieved_rate) }}</b>
              <span class="sd-st-badge" :class="stationBadge(r).cls">{{ stationBadge(r).text }}</span>
            </div>
          </div>
          <div v-else class="sd-empty">
            {{ onlyRisk && !heroBounds ? '未配置门槛百分比，无法判定「低于门槛」；请先在「考核设置 → 标准达成设置」中配置' : '当前站点下暂无数据' }}
          </div>
        </section>

        <aside v-if="selectedRow && !detailDismissed" class="sd-panel sd-detail" aria-label="站点诊断">
          <header class="sd-panel-hd">
            <h2 class="sd-panel-title">站点诊断</h2>
            <button type="button" class="sd-link" @click="detailDismissed = true">关闭</button>
          </header>
          <div class="sd-dt-body">
            <div class="sd-dt-top">
              <div>
                <div class="sd-dt-name">{{ selectedRow.team_name }}</div>
                <div class="sd-hint">全天口径 · 达成标准1及以上</div>
              </div>
              <div class="sd-dt-rate num" :style="{ color: rateColor(selectedRow, 'achieved_rate') }">
                {{ fmtPct(selectedRow.achieved_rate) }}
              </div>
            </div>
            <div class="sd-kv-list">
              <div class="sd-kv"><span>达标 / 天应排</span><b class="num">{{ fmtInt(selectedRow.achieved_num) }} / {{ fmtInt(selectedRow.scale_target) }}</b></div>
              <div class="sd-kv"><span>门槛 / 封顶人数</span><b class="num">{{ selectedRow.threshold_count == null ? '未设置' : fmtInt(selectedRow.threshold_count) }} / {{ selectedRow.cap_count == null ? '未设置' : fmtInt(selectedRow.cap_count) }}</b></div>
              <div class="sd-kv"><span>门槛 / 封顶百分比</span><b class="num">{{ boundText(selectedRow) }}</b></div>
              <div class="sd-kv"><span>排班满足率</span><b class="num" :class="rateCls(selectedRow.schedule_rate)">{{ fmtPct(selectedRow.schedule_rate) }}</b></div>
              <div class="sd-kv"><span>总预计达成率</span><b class="num" :style="{ color: rateColor(selectedRow, 'expected_achievable_rate') }">{{ fmtPct(selectedRow.expected_achievable_rate) }}</b></div>
              <div class="sd-kv"><span>排班 / 未排班预计达成</span><b class="num">{{ fmtInt(selectedRow.expected_scheduled_num) }} / {{ fmtInt(selectedRow.expected_unscheduled_num) }} 人</b></div>
              <div class="sd-kv"><span>排班预计达成率</span><b class="num" :style="{ color: rateColor(selectedRow, 'scheduled_expected_achievable_rate') }">{{ fmtPct(selectedRow.scheduled_expected_achievable_rate) }}</b></div>
              <div class="sd-kv"><span>有单骑手 / 未达标</span><b class="num">{{ fmtInt(selectedRow.rider_with_order) }} / {{ fmtInt(selectedRow.unachieved_num) }}</b></div>
              <div class="sd-kv" v-if="selectedRow.carry_unknown_num > 0"><span>背单时长未知</span><b class="num is-warn">{{ fmtInt(selectedRow.carry_unknown_num) }} 人</b></div>
              <div class="sd-kv"><span>尖峰激励（标准2~5）</span><b class="num">{{ fmtPct(selectedRow.peak_incentive) }}</b></div>
            </div>
            <div class="sd-dt-std">
              <div class="sd-dt-sec">标准档位分布</div>
              <div class="sd-std-chips num">
                <span v-for="k in 5" :key="k" class="sd-std-chip">标准{{ k }} <b>{{ fmtInt(selectedRow['std' + k]) }}</b></span>
              </div>
            </div>
            <div v-if="selectedRow.data_note" class="sd-dt-note">{{ selectedRow.data_note }}</div>
            <div class="sd-dt-cta">
              <el-button size="small" type="primary" plain @click="openRiderFor(selectedRow)">查看该站骑手明细 ↗</el-button>
              <el-button size="small" @click="tab = 'station'">站点报表</el-button>
            </div>
          </div>
        </aside>
      </div>

      <!-- 视图二：站点看板（原表全量列、合计置顶、自定义排序与渐变配色不变） -->
      <section v-else-if="tab === 'station'" class="sd-panel sd-table-panel" aria-label="站点看板">
        <header class="sd-panel-hd">
          <h2 class="sd-panel-title">站点报表</h2>
        </header>
        <div class="sd-table-fill">
          <el-table
            v-loading="loading" :data="stationRows" size="small"
            class="sd-table" height="100%" :row-class-name="stationRowClass"
            @sort-change="onStationSort"
          >
          <el-table-column prop="team_name" label="站点" :min-width="stationColWidth" fixed sortable="custom" class-name="sd-station-col" />
          <el-table-column prop="scale_target" label="天应排" min-width="92" align="center" sortable="custom" />
          <el-table-column label="门槛" min-width="86" align="center" sortable="custom">
            <template #default="{ row }">
              <span v-if="row._isTotal">{{ row.threshold_count == null ? '—' : row.threshold_count }}</span>
              <span v-else-if="row.threshold_count == null" class="sd-warn" :title="row.data_note || '未设置门槛'">未设置</span>
              <span v-else>{{ row.threshold_count }}</span>
            </template>
          </el-table-column>
          <el-table-column label="封顶" min-width="86" align="center" sortable="custom">
            <template #default="{ row }">
              <span v-if="row._isTotal">{{ row.cap_count == null ? '—' : row.cap_count }}</span>
              <span v-else-if="row.cap_count == null" class="sd-warn" :title="row.data_note || '未设置封顶'">未设置</span>
              <span v-else>{{ row.cap_count }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="scheduled_num" label="排班" min-width="86" align="center" sortable="custom" />
          <el-table-column prop="schedule_rate" label="排班满足率" min-width="120" align="center" sortable="custom" show-overflow-tooltip>
            <template #default="{ row }"><span :class="rateCls(row.schedule_rate)">{{ fmtPct(row.schedule_rate) }}</span></template>
          </el-table-column>
          <el-table-column prop="rider_with_order" label="有单" min-width="86" align="center" sortable="custom" />
          <el-table-column prop="achieved_num" label="达标" min-width="86" align="center" sortable="custom" />
          <el-table-column prop="achieved_rate" label="达成率" min-width="96" align="center" sortable="custom" show-overflow-tooltip>
            <template #default="{ row }">
              <span :class="gradientRateCell(row, 'achieved_rate', gradeCfg).cls" :style="gradientRateCell(row, 'achieved_rate', gradeCfg).style">{{ fmtPct(row.achieved_rate) }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="expected_scheduled_num" label="排班预计达成人数" min-width="138" align="center" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="scheduled_expected_achievable_rate" label="排班预计达成率" min-width="130" align="center" sortable="custom" show-overflow-tooltip>
            <template #default="{ row }">
              <span :class="gradientRateCell(row, 'scheduled_expected_achievable_rate', gradeCfg).cls" :style="gradientRateCell(row, 'scheduled_expected_achievable_rate', gradeCfg).style">{{ fmtPct(row.scheduled_expected_achievable_rate) }}</span>
            </template>
          </el-table-column>
          <el-table-column prop="expected_unscheduled_num" label="未排班预计达成人数" min-width="150" align="center" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="expected_achievable_num" label="总预计达成人数" min-width="132" align="center" sortable="custom" show-overflow-tooltip />
          <el-table-column prop="expected_achievable_rate" label="总预计达成率" min-width="124" align="center" sortable="custom" show-overflow-tooltip>
            <template #default="{ row }">
              <span :class="gradientRateCell(row, 'expected_achievable_rate', gradeCfg).cls" :style="gradientRateCell(row, 'expected_achievable_rate', gradeCfg).style">{{ fmtPct(row.expected_achievable_rate) }}</span>
            </template>
          </el-table-column>
          </el-table>
        </div>
      </section>

      <!-- 视图三：骑手看板（筛选 / 列设置 / 自定义排序 / 分页全部保留） -->
      <section v-else class="sd-panel sd-rider-body" aria-label="骑手看板">
        <header class="sd-panel-hd">
          <h2 class="sd-panel-title">骑手明细</h2>
          <span class="sd-chip sd-chip-neutral num">{{ riderTotal }} 名骑手</span>
        </header>
        <div class="sd-table-fill">
          <el-table
            v-loading="riderLoading" :data="riderPagedRows" size="small"
            class="sd-table" height="100%" empty-text="暂无骑手数据" @sort-change="onRiderSort"
          >
            <el-table-column prop="rider_id" label="骑手ID" :min-width="riderColWidths['rider_id']" fixed sortable="custom" />
            <el-table-column prop="rider_name" label="骑手姓名" :min-width="riderColWidths['rider_name']" fixed sortable="custom">
              <template #default="{ row }">
                <span>{{ row.rider_name }}</span><el-tag size="small" :type="row.scheduled ? 'success' : 'info'" class="sd-sched-tag">{{ row.scheduled ? '排班' : '未排班' }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column prop="team_name" label="所属站点" :min-width="riderColWidths['team_name']" sortable="custom" />
            <el-table-column v-if="colVisible('valid_orders')" prop="valid_orders" label="有效完成单量" :min-width="riderColWidths['valid_orders']" align="center" sortable="custom" />
            <el-table-column v-if="colVisible('valid_online_min')" prop="valid_online_min" label="有效出勤时长" :min-width="riderColWidths['valid_online_min']" align="center" sortable="custom">
              <template #default="{ row }">{{ fmtDur(row.valid_online_min) }}</template>
            </el-table-column>
            <el-table-column v-if="colVisible('full_day_carry_min')" prop="full_day_carry_min" label="全天背单时长" :min-width="riderColWidths['full_day_carry_min']" align="center" sortable="custom">
              <template #default="{ row }">{{ fmtDur(row.full_day_carry_min) }}</template>
            </el-table-column>
            <el-table-column v-if="colVisible('achieved_standard')" prop="achieved_standard" label="达成标准" :min-width="riderColWidths['achieved_standard']" align="center" sortable="custom">
              <template #default="{ row }"><el-tag size="small" :type="stdType(row.achieved_standard)">{{ row.achieved_standard }}</el-tag></template>
            </el-table-column>
            <el-table-column v-if="colVisible('std1_forecast_level')" prop="std1_forecast_level" label="预计可达标" :min-width="riderColWidths['std1_forecast_level']" align="center" sortable="custom">
              <template #default="{ row }"><el-tag size="small" :type="fcType(row.std1_forecast)">{{ row.std1_forecast }}</el-tag></template>
            </el-table-column>
            <el-table-column v-if="colVisible('next_level_order_gap')" prop="next_level_order_gap" label="距下一标准单量差值" :min-width="riderColWidths['next_level_order_gap']" align="center" sortable="custom">
              <template #default="{ row }"><span :class="{ 'sd-zero-gray': Number(row.next_level_order_gap) === 0 }">{{ row.next_level_order_gap }}</span></template>
            </el-table-column>
            <el-table-column v-if="colVisible('prev_level_duration_gap')" prop="prev_level_duration_gap" label="距下一标准时长差异" :min-width="riderColWidths['prev_level_duration_gap']" align="center" sortable="custom">
              <template #default="{ row }"><span :class="{ 'sd-zero-gray': Number(row.prev_level_duration_gap) === 0 }">{{ fmtDur(row.prev_level_duration_gap) }}</span></template>
            </el-table-column>
            <el-table-column v-if="colVisible('carry_gap_min')" prop="carry_gap_min" label="全天背单时长差异" :min-width="riderColWidths['carry_gap_min']" align="center" sortable="custom">
              <template #default="{ row }"><span :class="{ 'sd-zero-gray': Number(row.carry_gap_min) === 0 }">{{ fmtDur(row.carry_gap_min) }}</span></template>
            </el-table-column>
            <el-table-column v-if="colVisible('online_status_code')" prop="online_status_code" label="在线状态" :min-width="riderColWidths['online_status_code']" align="center" sortable="custom">
              <template #default="{ row }"><el-tag size="small" :type="onlineTagType(row.online_status_code)">{{ row.online_status || '—' }}</el-tag></template>
            </el-table-column>
            <el-table-column v-if="colVisible('delivering_orders')" prop="delivering_orders" label="配送中单量" :min-width="riderColWidths['delivering_orders']" align="center" sortable="custom">
              <template #default="{ row }"><span :class="{ 'sd-zero-gray': Number(row.delivering_orders) === 0 }">{{ row.delivering_orders }}</span></template>
            </el-table-column>
            <el-table-column v-if="colVisible('non_today_orders')" prop="non_today_orders" label="非今日订单" :min-width="riderColWidths['non_today_orders']" align="center" sortable="custom">
              <template #default="{ row }"><span :class="{ 'sd-zero-gray': Number(row.non_today_orders) === 0 }">{{ row.non_today_orders }}</span></template>
            </el-table-column>
            <el-table-column v-if="colVisible('reverse_orders')" prop="reverse_orders" label="逆向单" :min-width="riderColWidths['reverse_orders']" align="center" sortable="custom">
              <template #default="{ row }"><span :class="{ 'sd-zero-gray': Number(row.reverse_orders) === 0 }">{{ row.reverse_orders }}</span></template>
            </el-table-column>
            <el-table-column v-if="colVisible('reassign_orders')" prop="reassign_orders" label="改派单" :min-width="riderColWidths['reassign_orders']" align="center" sortable="custom">
              <template #default="{ row }"><span :class="{ 'sd-zero-gray': Number(row.reassign_orders) === 0 }">{{ row.reassign_orders }}</span></template>
            </el-table-column>
          </el-table>
        </div>
        <el-pagination
          class="sd-pager" background size="small" :layout="pagerLayout"
          :total="riderTotal" :page-size="riderPageSize" :current-page="riderPage"
          :page-sizes="[25, 50, 75, 100]"
          @current-change="riderPage = $event" @size-change="onRiderSizeChange"
        />
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { Search, Refresh, Setting } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';

import { filterRiders } from '@shared/utils/riderFilter.js';
import {
  fetchTeams, fetchStandardStationReport, fetchStandardRiders,
  refreshStandard, fetchRefreshStatus, fetchStandardGradeGlobal,
} from '@shared/api/dashboards.js';
import {
  ALL_SENTINEL, OVERVIEW_SORTS, RIDER_COLUMNS, COL_GROUPS, DEFAULT_COL_VIS,
  apiErrorOf, boundsFor, cmpVal, fcRank, fcType, fmtDur, fmtInt, fmtPct,
  gradientRateCell, gradientRateColor, humanizeErr, num, onlineSort, onlineTagType,
  rateCls, riderColText, riderSortVal, sortOverview, sortRows, stdRank, stdType,
  totalRowOf,
} from './standard-board-model.js';

const VIEW_OPTIONS = [
  { label: '站点总览', value: 'overview' },
  { label: '站点看板', value: 'station' },
  { label: '骑手看板', value: 'rider' },
];

const teams = ref([]);
const teamSel = ref('__all__');
/* 站点下拉严格按「标准达成设置」里当前月份的参与站点（partIds）显示，不回落全部站点、不回落默认站点 */
const partIds = ref(new Set());
/* 「标准达成设置」里的门槛/封顶百分比（与 achieved_rate 同为百分数口径），用于达成率渐变配色 */
const gradeCfg = ref({ default: { threshold: null, cap: null }, teams: {} });
const monthConfigured = ref(true);
const configFailed = ref(false);
const teamOptions = computed(() => (teams.value || []).filter((t) => partIds.value.has(String(t.id))));
const noStationConfig = computed(() => partIds.value.size === 0 && !configFailed.value);
const tab = ref('overview');
const riderFilter = ref('');

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/* 看板固定按打开当天取数：日期选择已移除，但保留原默认日期口径 */
const queryDate = todayStr();
const todayYmd = queryDate.slice(5);
function monthOf() { return queryDate.slice(0, 7); }

const data = ref(null);
const loadedOnce = ref(false);
const loading = ref(false);
const refreshing = ref(false);
/* 刷新反馈落在状态标签上：成功短暂展示，失败持续到下一次刷新 */
const refreshState = ref('');   // '' | 'success' | 'error'
const refreshMsg = ref('');
let refreshStateTimer = null;
function setRefreshState(state, msg = '') {
  if (refreshStateTimer) clearTimeout(refreshStateTimer);
  refreshStateTimer = null;
  refreshState.value = state;
  refreshMsg.value = msg;
  if (state === 'success') {
    refreshStateTimer = setTimeout(() => {
      refreshState.value = '';
      refreshMsg.value = '';
    }, 4000);
  }
}

/* ============ 显式错误收集：任何失败都必须有来源、原文与重试入口 ============ */
const errors = ref([]);
function setError(key, scope, message) {
  const item = { key, scope, message: humanizeErr(message) || '未知错误' };
  const idx = errors.value.findIndex((e) => e.key === key);
  const next = errors.value.slice();
  if (idx >= 0) next.splice(idx, 1, item);
  else next.push(item);
  errors.value = next;
}
function clearError(...keys) {
  errors.value = errors.value.filter((e) => !keys.includes(e.key));
}
function retryScope(key) {
  if (key === 'stations' || key === 'schema') load();
  else if (key === 'riders') loadRiders();
  else if (key === 'config') refreshParticipating();
  else if (key === 'teams') loadTeams();
  else if (key === 'status') restoreRefreshState();
  else if (key === 'refresh') onRefresh();
  else if (key === 'poll') (refreshing.value ? poll() : onRefresh());
}

/* 进度轮询兜底：与后端 REFRESH_MAX_SEC 对齐；后端卡死时 running 一直 true，
   故加本地总时长上限 + 后端 elapsed_sec 上限两道闸，并显式暴露轮询异常。 */
const POLL_MAX_SEC = 15 * 60;
const POLL_FAIL_LIMIT = 3;
let pollTimer = null;
let pollStartedAt = 0;
let pollFailures = 0;
function stopPolling(reason) {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  refreshing.value = false;
  loading.value = false;
  riderLoading.value = false;
  if (reason) {
    setError('refresh', '刷新超时', reason);
    ElMessage({ type: 'warning', message: reason, duration: 10000, showClose: true });
  }
}

// 刷新按钮冷却倒计时：对齐后端 refresh-all 频控（RATE_LIMIT_SEC=60，全局 REFRESH_ALL_GLOBAL_GAP_SEC=15）
const cooldown = ref(0);
let cooldownTimer = null;
const REFRESH_COOLDOWN_SEC = 60;
const isNarrow = ref(false);
let pagerMq = null;
function onPagerMqChange(e) { isNarrow.value = e.matches; }
const pagerLayout = computed(() => isNarrow.value
  ? 'total, sizes, prev, pager, next'
  : 'total, sizes, prev, pager, next, jumper');
function startCooldown(sec) {
  const s = Math.max(1, Math.ceil(Number(sec) || REFRESH_COOLDOWN_SEC));
  cooldown.value = s;
  if (cooldownTimer) clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    cooldown.value -= 1;
    if (cooldown.value <= 0) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
      cooldown.value = 0;
    }
  }, 1000);
}

const rows = computed(() => (data.value && Array.isArray(data.value.rows) ? data.value.rows : []));
const needRefresh = computed(() => rows.value.some((r) => r.need_refresh) || (data.value && data.value.need_refresh));
const dataNote = computed(() => (data.value && data.value.data_note) || '');
const dataTime = computed(() => (data.value && data.value.data_time) || '');
const dataTimeShort = computed(() => {
  const t = dataTime.value;
  if (!t) return '未知';
  return t.length >= 16 ? `${t.slice(5, 10)} ${t.slice(11, 16)}` : t;
});
const dataStale = computed(() => {
  const t = dataTime.value;
  if (!t) return true;
  return t.slice(0, 10) < queryDate;
});
const statusText = computed(() => {
  if (refreshing.value) return '刷新中，等待后端落盘…';
  if (errors.value.length) return '存在数据/刷新异常，详见下方提示';
  if (refreshState.value === 'success') return '已刷新';
  if (refreshState.value === 'error') return '刷新失败';
  return `刷新于 ${dataTimeShort.value}${dataStale.value ? '（数据可能已过期）' : ''}`;
});
const liveClass = computed(() => {
  if (errors.value.length || refreshState.value === 'error') return 'is-error';
  if (refreshing.value || loading.value) return 'is-busy';
  if (dataStale.value) return 'is-stale';
  return 'is-ok';
});
const contextMeta = computed(() => {
  const n = teamOptions.value.length;
  return `参与站点 ${n} 个${configFailed.value ? '（配置读取失败）' : ''}`;
});

/* 数据状态与配置提示全部明文展示，不藏在 tooltip 里 */
const notices = computed(() => {
  const list = [];
  if (needRefresh.value) {
    list.push({
      key: 'refresh', type: 'warning',
      text: '当前数据尚未刷新，可点右上角「刷新数据」拉取最新结果，或重新读取已落盘数据。',
      retry: 'stations', retryLabel: '重新读取',
    });
  }
  if (dataNote.value) list.push({ key: 'note', type: 'warning', text: dataNote.value });
  if (noStationConfig.value) {
    const m = monthOf();
    list.push({
      key: 'config', type: 'warning',
      text: monthConfigured.value
        ? `${m} 月份未添加任何参与考核站点（已保存为空），请到「考核设置 → 标准达成设置」添加站点。`
        : `${m} 月份尚未配置考核标准，请到「考核设置 → 标准达成设置」为该月份添加参与站点并保存，看板才会展示数据。`,
    });
  }
  if (dataStale.value && !loading.value && !needRefresh.value && rows.value.length > 0) {
    list.push({
      key: 'stale', type: 'warning',
      text: `数据刷新时间（${dataTime.value || '未知'}）早于当天或未知，当前展示结果可能已过期。`,
      retry: 'stations', retryLabel: '重新读取',
    });
  }
  if (refreshState.value === 'success') {
    list.push({
      key: 'success', type: 'success',
      text: `刷新完成，数据刷新时间：${dataTime.value || '未知'}`,
    });
  }
  return list;
});

/* ============ L1 结论区（全部派生自合计行，与站点看板口径完全一致） ============ */
const total = computed(() => totalRowOf(rows.value));
const heroBounds = computed(() => boundsFor(total.value, gradeCfg.value));
const heroGap = computed(() => {
  const t = total.value;
  const base = t.threshold_count != null ? t.threshold_count : t.scale_target;
  return Math.max(0, num(base) - num(t.achieved_num));
});
const heroBadge = computed(() => {
  if (!heroBounds.value || total.value.achieved_rate == null) return '门槛未配置';
  const rate = Number(total.value.achieved_rate);
  if (rate < heroBounds.value.threshold) return '低于门槛';
  if (heroBounds.value.cap > 100 && rate >= heroBounds.value.cap) return '已达封顶';
  return '达标区间';
});
const heroTone = computed(() => {
  if (!heroBounds.value || total.value.achieved_rate == null) return 'is-none';
  const rate = Number(total.value.achieved_rate);
  if (rate < heroBounds.value.threshold) return 'is-bad';
  if (heroBounds.value.cap > 100 && rate >= heroBounds.value.cap) return 'is-ok';
  return 'is-warn';
});
const heroBarColor = computed(() =>
  gradientRateColor(total.value, 'achieved_rate', gradeCfg.value) || 'var(--c-brand)');
const expectedDeltaText = computed(() => {
  const d = num(total.value.expected_achievable_num) - num(total.value.achieved_num);
  return d > 0 ? `较当前 +${fmtInt(d)} 人` : '无进一步增量';
});

function clampRate(v) {
  if (v == null || !Number.isFinite(Number(v))) return 0;
  return Math.max(0, Math.min(100, Number(v)));
}
function rateColor(row, key) {
  return gradientRateColor(row, key, gradeCfg.value) || (key === 'achieved_rate' ? 'var(--c-brand)' : 'var(--el-color-primary)');
}
function isBelowThreshold(row) {
  const b = boundsFor(row, gradeCfg.value);
  return !!(b && row.achieved_rate != null && Number(row.achieved_rate) < b.threshold);
}
function stationBadge(row) {
  const b = boundsFor(row, gradeCfg.value);
  if (!b || row.achieved_rate == null) return { text: '门槛未配置', cls: 'is-none' };
  const rate = Number(row.achieved_rate);
  if (rate < b.threshold) return { text: '低于门槛', cls: 'is-bad' };
  if (b.cap > 100 && rate >= b.cap) return { text: '已达封顶', cls: 'is-ok' };
  return { text: '达标区间', cls: 'is-warn' };
}
function boundText(row) {
  const b = boundsFor(row, gradeCfg.value);
  return b ? `${fmtPct(b.threshold)} / ${fmtPct(b.cap)}` : '未配置';
}

/* ============ 站点总览 ============ */
const onlyRisk = ref(false);
const overviewSortBy = ref('risk');
const selectedTeamId = ref(null);
const detailDismissed = ref(false);
const filteredOverview = computed(() => {
  const list = onlyRisk.value ? rows.value.filter(isBelowThreshold) : rows.value;
  return sortOverview(list, overviewSortBy.value, gradeCfg.value);
});
const selectedRow = computed(() =>
  rows.value.find((r) => String(r.team_id) === String(selectedTeamId.value))
  || filteredOverview.value[0] || null);
watch(rows, (list) => {
  if (list.length && !list.some((r) => String(r.team_id) === String(selectedTeamId.value))) {
    selectedTeamId.value = list[0].team_id;
  }
}, { immediate: true });
function selectRow(r) {
  selectedTeamId.value = r.team_id;
  detailDismissed.value = false;
}
function openRiderFor(row) {
  if (row && row.team_id != null && partIds.value.has(String(row.team_id))) {
    teamSel.value = row.team_id;
  }
  tab.value = 'rider';
}

/* ============ 站点看板：合计行固定在第一行；自定义排序只作用于站点行 ============ */
const stationSortProp = ref('');
const stationSortOrder = ref('');
function onStationSort({ prop, order }) {
  stationSortProp.value = prop || '';
  stationSortOrder.value = order || '';
}
const stationRows = computed(() => {
  const list = sortRows(rows.value, stationSortProp.value, stationSortOrder.value);
  return list.length ? [total.value, ...list] : [];
});
function stationRowClass({ row }) { return row._isTotal ? 'sd-total-row' : ''; }

/* ============ 骑手看板筛选（沿用 @shared/utils/riderFilter.js 口径） ============ */
const riderLoading = ref(false);
const riderRows = ref([]);
const riderLoaded = ref(false);
function useAllToggle(options, model) {
  const selected = computed(() => model.value.filter((v) => v !== ALL_SENTINEL));
  function onChange(val) {
    const arr = Array.isArray(val) ? val : [];
    const opts = options.value
      .map((o) => (typeof o === 'string' ? o : o.value))
      .filter((v) => v && v !== ALL_SENTINEL);
    const hadAll = model.value.includes(ALL_SENTINEL);
    const hasAll = arr.includes(ALL_SENTINEL);
    const picked = arr.filter((v) => opts.includes(v));

    if (hasAll && !hadAll) { model.value = opts.length ? [...opts, ALL_SENTINEL] : []; return; }
    if (!hasAll && hadAll) {
      model.value = picked.length === opts.length && opts.length > 0 ? [] : picked;
      return;
    }
    model.value = picked.length === opts.length && opts.length > 0
      ? [...picked, ALL_SENTINEL] : picked;
  }
  return { selected, onChange };
}

const riderStdFilter = ref([]);
const riderStdOptions = computed(() => {
  const set = new Set();
  (riderRows.value || []).forEach((r) => { if (r.achieved_standard != null) set.add(r.achieved_standard); });
  return [...set];
});
const { selected: riderStdSelected, onChange: onStdChange } = useAllToggle(riderStdOptions, riderStdFilter);

const riderOnlineFilter = ref([]);
const riderOnlineOptions = computed(() => [
  { label: '全部', value: ALL_SENTINEL },
  { label: '在线', value: '在线' },
  { label: '小休', value: '小休' },
  { label: '下线', value: '下线' },
]);
const { selected: riderOnlineSelected, onChange: onOnlineChange } = useAllToggle(riderOnlineOptions, riderOnlineFilter);
const hasRiderFilter = computed(() => !!(riderFilter.value || riderStdSelected.value.length || riderOnlineSelected.value.length));
function resetRiderFilters() {
  riderFilter.value = '';
  riderStdFilter.value = [];
  riderOnlineFilter.value = [];
}
const riderRowsView = computed(() => filterRiders(riderRows.value, {
  name: riderFilter.value,
  std: riderStdSelected.value,
  online: riderOnlineSelected.value,
}));

const riderPage = ref(1);
const riderPageSize = ref(25);
const riderSortProp = ref('');
const riderSortOrder = ref('');
function onRiderSort({ prop, order }) {
  riderSortProp.value = prop || '';
  riderSortOrder.value = order || '';
  riderPage.value = 1;
}
function onRiderSizeChange(size) {
  riderPageSize.value = size;
  riderPage.value = 1;
}
const riderSortedRows = computed(() => {
  const arr = riderRowsView.value.slice();
  if (riderSortProp.value && riderSortOrder.value) {
    const mul = riderSortOrder.value === 'ascending' ? 1 : -1;
    arr.sort((a, b) => mul * cmpVal(riderSortVal(a, riderSortProp.value), riderSortVal(b, riderSortProp.value)));
  }
  return arr;
});
const riderTotal = computed(() => riderSortedRows.value.length);
const riderPagedRows = computed(() => {
  const start = (riderPage.value - 1) * riderPageSize.value;
  return riderSortedRows.value.slice(start, start + riderPageSize.value);
});
watch([riderFilter, riderStdFilter, riderOnlineFilter], () => { riderPage.value = 1; });

/* 全列自适应最小列宽：用 canvas 按 small 表格实际字号(12px)实测「表头 / 单元格」文本像素宽度 */
let _measureCtx = null;
function measureTextWidth(str, fontSize = 12, fontWeight = 400) {
  if (str == null) return 0;
  const family = typeof window !== 'undefined'
    ? (getComputedStyle(document.body).fontFamily || 'sans-serif')
    : 'sans-serif';
  if (!_measureCtx) _measureCtx = document.createElement('canvas').getContext('2d');
  if (!_measureCtx) {
    // 无 canvas 2d 上下文（如 jsdom）：按中英文字符宽度估算，列宽仍可用
    let w = 0;
    for (const ch of String(str)) w += /[\u4e00-\u9fa5\uff00-\uffef]/.test(ch) ? fontSize : fontSize * 0.6;
    return w;
  }
  _measureCtx.font = `${fontWeight} ${fontSize}px ${family}`;
  return _measureCtx.measureText(String(str)).width;
}
function riderColFitWidth(c) {
  const cellPadding = 16;
  const sortCaret = 24;
  const safe = 8;
  const headerW = measureTextWidth(c.label, 12, 600) + cellPadding + sortCaret + safe;
  let bodyMax = 0;
  for (const r of (riderRows.value || [])) {
    const w = measureTextWidth(riderColText(r, c), 12);
    if (w > bodyMax) bodyMax = w;
  }
  const bodyW = bodyMax + cellPadding + (c.tag ? 20 : 0) + (c.extra || 0) + safe;
  return Math.max(80, Math.ceil(Math.max(headerW, bodyW)));
}
const fontReadyTick = ref(0);
const riderColWidths = computed(() => {
  void fontReadyTick.value;
  const m = {};
  for (const c of RIDER_COLUMNS) m[c.prop] = riderColFitWidth(c);
  return m;
});
/* 站点列按实际站名长度自适应宽度（140~200px），超长站名在单元格内换行，不省略、不过度挤占数值区 */
const stationColWidth = computed(() => {
  void fontReadyTick.value;
  let maxW = measureTextWidth('站点', 12, 600);
  for (const r of rows.value) {
    const w = measureTextWidth(r.team_name || '', 12);
    if (w > maxW) maxW = w;
  }
  return Math.min(200, Math.max(140, Math.ceil(maxW + 16 + 24 + 8)));
});
const colVis = reactive({ ...DEFAULT_COL_VIS });
function colVisible(prop) { return colVis[prop] === true; }

/* ============ 取数：所有异常（含 HTTP 200 的 ok:false）均显式上报 ============ */
async function loadTeams() {
  try {
    const res = await fetchTeams();
    const err = apiErrorOf(res) || (res && res.teams === undefined ? '站点目录响应缺少 teams 字段' : '');
    if (err) {
      setError('teams', '站点目录读取失败', err);
      ElMessage.error(`站点目录读取失败：${err}`);
      return;
    }
    teams.value = (res && res.teams) || [];
    clearError('teams');
  } catch (e) {
    setError('teams', '站点目录读取失败', e.message || '网络异常');
    ElMessage.error(`站点目录读取失败：${e.message || '网络异常'}`);
  }
}

async function load() {
  loading.value = true;
  try {
    const res = await fetchStandardStationReport({ team: teamSel.value, start: queryDate, end: queryDate, month: monthOf() });
    const err = apiErrorOf(res);
    if (err) {
      clearError('schema');
      setError('stations', '站点看板读取失败', err);
      ElMessage.error(`站点看板读取失败：${err}`);
      data.value = { rows: [] };
    } else {
      data.value = res || {};
      clearError('stations');
      // 旧版计算服务未输出拆分字段时，必须显式暴露，不能让三列静默显示「—」或 0
      const list = Array.isArray(res && res.rows) ? res.rows : [];
      const missingSplit = list.some((r) => r && (
        r.expected_scheduled_num == null
        || r.expected_unscheduled_num == null
        || r.scheduled_expected_achievable_rate == null
      ));
      if (missingSplit) {
        setError(
          'schema', '后端字段缺失',
          '站点报表未返回「排班预计达成人数 / 未排班预计达成人数 / 排班预计达成率」，'
          + '请确认计算服务已部署最新代码并重启后再刷新',
        );
      } else {
        clearError('schema');
      }
    }
  } catch (e) {
    clearError('schema');
    setError('stations', '站点看板读取失败', e.message || '加载失败');
    ElMessage.error(`站点看板读取失败：${e.message || '加载失败'}`);
    data.value = { rows: [] };
  } finally {
    loading.value = false;
    loadedOnce.value = true;
  }
}

async function loadRiders() {
  riderLoading.value = true;
  try {
    const res = await fetchStandardRiders({ team: teamSel.value, start: queryDate, end: queryDate, month: monthOf() });
    const err = apiErrorOf(res);
    if (err) {
      setError('riders', '骑手数据加载失败', err);
      ElMessage.error(`骑手数据加载失败：${err}`);
      riderRows.value = [];
    } else {
      riderRows.value = (res && res.rows) || [];
      riderLoaded.value = true;
      clearError('riders');
    }
  } catch (e) {
    setError('riders', '骑手数据加载失败', e.message || '网络异常');
    ElMessage.error(`骑手数据加载失败：${e.message || '网络异常'}`);
    riderRows.value = [];
  } finally {
    riderLoading.value = false;
  }
}

/* 当前月份的参与考核站点与门槛/封顶配置（驱动站点下拉与渐变配色） */
async function refreshParticipating() {
  try {
    const res = await fetchStandardGradeGlobal(monthOf());
    const err = apiErrorOf(res);
    if (err) {
      configFailed.value = true;
      setError('config', '考核标准配置读取失败', err);
      ElMessage.error(`考核标准配置读取失败：${err}`);
      return;
    }
    configFailed.value = false;
    monthConfigured.value = !!(res && res.configured);
    partIds.value = new Set(Object.keys((res && res.teams) || {}));
    const pct = (cfg) => ({
      threshold: cfg && cfg.threshold_pct != null && cfg.threshold_pct !== '' ? Number(cfg.threshold_pct) : null,
      cap: cfg && cfg.cap_pct != null && cfg.cap_pct !== '' ? Number(cfg.cap_pct) : null,
    });
    const teamsCfg = {};
    for (const [tid, cfg] of Object.entries((res && res.teams) || {})) {
      teamsCfg[String(tid)] = pct(cfg);
    }
    gradeCfg.value = { default: pct(res && res.default), teams: teamsCfg };
    if (teamSel.value !== '__all__' && !partIds.value.has(String(teamSel.value))) {
      teamSel.value = '__all__';
    }
    clearError('config');
  } catch (e) {
    configFailed.value = true;
    setError('config', '考核标准配置读取失败', e.message || '网络异常');
    ElMessage.error(`考核标准配置读取失败：${e.message || '网络异常'}`);
  }
}

function onTeamChange() {
  riderLoaded.value = false;
  load();
  if (tab.value === 'rider') loadRiders();
}
watch(tab, (v) => {
  if (v === 'rider' && !riderLoaded.value) loadRiders();
});

async function onRefresh() {
  if (refreshing.value || cooldown.value > 0) return;
  clearError('refresh', 'poll');
  setRefreshState('');
  refreshing.value = true;
  loading.value = true;
  riderLoading.value = true;
  try {
    const body = { start: queryDate, end: queryDate };
    if (teamSel.value !== '__all__') body.teams = [teamSel.value];
    const res = await refreshStandard(body);
    if (res && res.already_running) {
      ElMessage.info('已有刷新任务在进行');
      startCooldown(REFRESH_COOLDOWN_SEC);
      poll();
      return;
    }
    if (!res || !res.ok) {
      const msg = apiErrorOf(res) || '刷新启动失败';
      setError('refresh', '刷新启动失败', msg);
      setRefreshState('error', msg);
      ElMessage.error(msg);
      refreshing.value = false;
      loading.value = false;
      riderLoading.value = false;
      return;
    }
    startCooldown(REFRESH_COOLDOWN_SEC);
    poll();
  } catch (e) {
    const ra = e && e.data && e.data.retry_after;
    startCooldown(ra && ra > 0 ? ra : REFRESH_COOLDOWN_SEC);
    const msg = humanizeErr(e.message || '刷新失败');
    setError('refresh', '刷新失败', msg);
    setRefreshState('error', msg);
    ElMessage.error(msg);
    refreshing.value = false;
    loading.value = false;
    riderLoading.value = false;
  }
}

function poll() {
  if (pollTimer) clearInterval(pollTimer);
  pollStartedAt = Date.now();
  pollFailures = 0;
  pollTimer = setInterval(async () => {
    // 闸一：本地等待上限（后端状态接口异常 / 进程重启后状态残留时的最后兜底）
    if ((Date.now() - pollStartedAt) / 1000 > POLL_MAX_SEC) {
      stopPolling('等待刷新超过 15 分钟仍未结束，已停止等待，请稍后重试');
      load();
      if (tab.value === 'rider') loadRiders();
      return;
    }
    try {
      const st = await fetchRefreshStatus();
      const err = apiErrorOf(st) || (!st || !st.status ? '刷新状态响应缺少 status 字段' : '');
      if (err) throw new Error(err);
      const status = st.status;
      // 闸二：后端自报已跑太久（watchdog 会强制收尾，收尾前先别干等）
      const elapsed = Number(status.elapsed_sec) || 0;
      if (elapsed > POLL_MAX_SEC) {
        stopPolling(`刷新已运行 ${elapsed}s 仍未结束，已停止等待（后端会按超时处理），请稍后重试`);
        load();
        if (tab.value === 'rider') loadRiders();
        return;
      }
      pollFailures = 0;
      clearError('poll');
      if (!status.running) {
        clearInterval(pollTimer); pollTimer = null;
        refreshing.value = false;
        loading.value = false;
        riderLoading.value = false;
        /* 后端把失败站点记在 status.error 里：只看 running=false 会一律提示「刷新完成」，
           于是阶段 0 取数失败也显示成功 —— 这里必须先把 error 摆到用户面前。 */
        const errs = Array.isArray(status.error) ? status.error : [];
        if (errs.length) {
          const first = String((errs[0] && errs[0].error) || '未知原因');
          const more = errs.length > 1 ? `（另有 ${errs.length - 1} 个站点同样失败）` : '';
          const msg = `刷新失败：${humanizeErr(first)}${more}`;
          setError('refresh', '刷新失败', msg);
          setRefreshState('error', msg);
          ElMessage({ type: 'error', message: msg, duration: 10000, showClose: true });
        } else {
          clearError('refresh');
          setRefreshState('success');
        }
        load();
        riderLoaded.value = false;
        if (tab.value === 'rider') loadRiders();
      }
    } catch (e) {
      pollFailures += 1;
      const msg = `刷新状态读取失败（第 ${pollFailures} 次）：${humanizeErr(e.message || '网络异常')}`;
      setError('poll', '刷新进度查询失败', pollFailures >= POLL_FAIL_LIMIT ? `${msg}，已连续失败 ${pollFailures} 次` : msg);
      ElMessage.error(msg);
      if (pollFailures >= POLL_FAIL_LIMIT) {
        stopPolling('连续 3 次无法读取刷新进度，已停止等待；请检查后端服务后重新刷新');
        load();
        if (tab.value === 'rider') loadRiders();
      }
    }
  }, 2000);
}

/* 页面刷新后恢复后端冷却与运行中任务；任何读取失败均显式暴露 */
async function restoreRefreshState() {
  try {
    const st = await fetchRefreshStatus();
    const err = apiErrorOf(st) || (!st || !st.status ? '刷新状态响应缺少 status 字段' : '');
    if (err) {
      setError('status', '刷新状态读取失败', err);
      ElMessage.error(`刷新状态读取失败：${err}`);
      return;
    }
    clearError('status');
    const sec = st.status.cooldown_sec;
    if (sec && sec > 0) startCooldown(sec);
    if (st.status.running) {
      refreshing.value = true;
      loading.value = true;
      poll();
    }
  } catch (e) {
    setError('status', '刷新状态读取失败', e.message || '网络异常');
    ElMessage.error(`刷新状态读取失败：${e.message || '网络异常'}`);
  }
}

onMounted(async () => {
  if (typeof window !== 'undefined' && window.matchMedia) {
    pagerMq = window.matchMedia('(max-width: 1280px)');
    isNarrow.value = pagerMq.matches;
    pagerMq.addEventListener('change', onPagerMqChange);
  }
  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { fontReadyTick.value += 1; });
  }
  await Promise.all([loadTeams(), load(), refreshParticipating(), restoreRefreshState()]);
});

onUnmounted(() => {
  if (cooldownTimer) clearInterval(cooldownTimer);
  if (refreshStateTimer) clearTimeout(refreshStateTimer);
  if (pollTimer) clearInterval(pollTimer);
  if (pagerMq) pagerMq.removeEventListener('change', onPagerMqChange);
});
</script>

<style scoped>
.sd {
  --ok: #1E8E4B; --ok-bg: #EAF7EE;
  --warn: #B87400; --warn-bg: #FFF4E0;
  --bad: #D93025;
  --sd-line: var(--el-border-color-lighter);
  padding: var(--sp-20); display: flex; flex-direction: column; gap: var(--sp-16);
  height: 100%; box-sizing: border-box; overflow: auto;
}
.num { font-variant-numeric: tabular-nums; }

/* L0 上下文条 */
.sd-ctx {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-16); flex-wrap: wrap;
  padding: var(--sp-14, 14px) var(--sp-16); border: var(--bw) solid var(--sd-line);
  border-radius: var(--r-modal); background: linear-gradient(115deg, var(--c-brand-soft), var(--el-bg-color) 62%);
  box-shadow: 0 1px 2px rgba(16,24,40,.04); flex: none;
}
.sd-ctx-left { display: flex; flex-direction: column; gap: var(--sp-4); min-width: 0; }
.sd-title-row { display: flex; align-items: center; gap: var(--sp-10); flex-wrap: wrap; }
.sd-title { margin: 0; font-size: 22px; line-height: 1.3; font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.sd-chip { display: inline-flex; align-items: center; padding: 2px var(--sp-10); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.sd-chip-brand { background: var(--c-brand-soft); color: var(--c-brand-dark); }
.sd-chip-neutral { background: var(--el-fill-color-light); color: var(--el-text-color-secondary); }
.sd-ctx-sub { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.sd-live { display: inline-flex; align-items: center; gap: var(--sp-6); }
.sd-live-dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: var(--el-color-success); }
.sd-live.is-busy .sd-live-dot { background: var(--el-color-warning); animation: sd-pulse 1.4s ease-in-out infinite; }
.sd-live.is-stale .sd-live-dot { background: var(--el-color-warning); }
.sd-live.is-error .sd-live-dot { background: var(--el-color-danger); }
@keyframes sd-pulse { 50% { opacity: .35; } }
.sd-ctx-tools { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.sd-site-sel { width: 168px; }

/* 错误与状态提示：全部常驻明文，不折叠进 tooltip */
.sd-alerts { display: flex; flex-direction: column; gap: var(--sp-8); flex: none; }
.sd-alert :deep(.el-alert__title) { font-size: var(--el-font-size-extra-small); line-height: var(--lh-normal); white-space: normal; }
.sd-alert :deep(.el-alert__content) { padding-top: var(--sp-4); }
.sd-retry {
  border: none; background: transparent; padding: 0; font: inherit; font-size: var(--el-font-size-extra-small);
  font-weight: var(--fw-semibold); color: inherit; text-decoration: underline; cursor: pointer;
}
.sd-retry:focus-visible { outline: 2px solid var(--c-brand); outline-offset: 2px; border-radius: 2px; }

/* L1 总览卡 */
.sd-hero { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-12); flex: none; }
.sd-kpi {
  display: flex; flex-direction: column; gap: var(--sp-8); padding: var(--sp-16); min-width: 0;
  border: var(--bw) solid var(--sd-line); border-radius: var(--r-modal);
  background: var(--el-bg-color); box-shadow: 0 1px 2px rgba(16,24,40,.04);
}
.sd-kpi-main { border-color: color-mix(in srgb, var(--c-brand) 32%, transparent); background: linear-gradient(130deg, var(--c-brand-soft), var(--el-bg-color) 72%); }
.sd-kpi.is-risk { border-color: color-mix(in srgb, var(--el-color-danger) 25%, transparent); }
.sd-kpi-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); flex-wrap: wrap; }
.sd-kpi-label { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); font-weight: var(--fw-semibold); }
.sd-kpi-main .sd-kpi-label { color: var(--c-brand-dark); }
.sd-tone { display: inline-flex; align-items: center; padding: 1px var(--sp-8); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.sd-tone.is-ok { color: var(--ok); background: var(--ok-bg); }
.sd-tone.is-warn { color: var(--warn); background: var(--warn-bg); }
.sd-tone.is-bad { color: var(--bad); background: var(--el-color-danger-light-9); }
.sd-tone.is-none { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.sd-kpi-val { font-size: 28px; line-height: 1.15; font-weight: var(--fw-bold); color: var(--el-text-color-primary); }
.sd-kpi-main .sd-kpi-val { color: var(--c-brand); }
.sd-kpi-val.is-bad { color: var(--bad); }
.sd-kpi-val small { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-regular); color: var(--el-text-color-secondary); margin-left: 2px; }
.sd-bar { height: 6px; border-radius: var(--r-pill); background: var(--el-fill-color-light); overflow: hidden; }
.sd-bar > i { display: block; height: 100%; border-radius: var(--r-pill); background: var(--c-brand); }
.sd-kpi-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); font-size: 11px; color: var(--el-text-color-secondary); flex-wrap: wrap; }

/* 工具栏 */
.sd-toolbar { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; flex: none; }
.sd-tools { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; margin-left: auto; }
.sd-chk { display: inline-flex; align-items: center; gap: 5px; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); cursor: pointer; user-select: none; }
.sd-sort { width: 210px; }

/* 站点总览与诊断 */
.sd-board { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(300px, .85fr); gap: var(--sp-12); align-items: start; flex: none; }
.sd-panel {
  border: var(--bw) solid var(--sd-line); border-radius: var(--r-modal);
  background: var(--el-bg-color); box-shadow: 0 2px 12px rgba(16,24,40,.05); overflow: hidden; min-width: 0;
}
.sd-panel-hd { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); padding: var(--sp-14, 14px) var(--sp-16); border-bottom: var(--bw) solid var(--el-fill-color-light); }
.sd-panel-title { display: inline-flex; align-items: center; gap: var(--sp-8); margin: 0; font-size: 15px; font-weight: var(--fw-semibold); letter-spacing: .01em; }
.sd-panel-title::before { content: ''; width: 3px; height: 14px; border-radius: var(--r-pill); background: var(--c-brand); }
.sd-st-list { display: flex; flex-direction: column; }
.sd-st-row {
  display: grid; grid-template-columns: minmax(96px, 1fr) minmax(140px, 1.5fr) 76px 78px;
  align-items: center; gap: var(--sp-10); padding: var(--sp-10) var(--sp-16);
  border-bottom: var(--bw) solid var(--el-fill-color-light); border-left: 3px solid transparent;
  cursor: pointer; transition: background var(--dur-fast);
}
.sd-st-row:last-child { border-bottom: none; }
.sd-st-row:hover { background: var(--el-fill-color-light); }
.sd-st-row.is-risk { background: color-mix(in srgb, var(--el-color-danger) 3%, transparent); border-left-color: color-mix(in srgb, var(--el-color-danger) 55%, transparent); }
.sd-st-row.is-sel { background: var(--c-brand-soft); border-left-color: var(--c-brand); }
.sd-st-row:focus-visible { outline: 2px solid var(--c-brand); outline-offset: -2px; }
.sd-st-name { font-weight: var(--fw-semibold); line-height: var(--lh-normal); overflow-wrap: anywhere; }
.sd-st-prog { display: flex; flex-direction: column; gap: var(--sp-4); min-width: 0; }
.sd-st-meta { font-size: 11px; color: var(--el-text-color-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sd-st-rate { text-align: right; }
.sd-st-badge { display: inline-flex; align-items: center; justify-content: center; padding: 1px var(--sp-6); border-radius: var(--r-pill); font-size: 11px; font-weight: var(--fw-semibold); white-space: nowrap; }
.sd-st-badge.is-bad { color: var(--bad); background: var(--el-color-danger-light-9); }
.sd-st-badge.is-warn { color: var(--warn); background: var(--warn-bg); }
.sd-st-badge.is-ok { color: var(--ok); background: var(--ok-bg); }
.sd-st-badge.is-none { color: var(--el-text-color-secondary); background: var(--el-fill-color-light); }
.sd-empty { padding: var(--sp-28) var(--sp-16); text-align: center; font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }
.sd-link { border: none; background: transparent; padding: var(--sp-4) 0; font: inherit; font-size: var(--el-font-size-extra-small); color: var(--c-brand-dark); cursor: pointer; }
.sd-link:hover { text-decoration: underline; }
.sd-link:focus-visible { outline: 2px solid var(--c-brand); outline-offset: 2px; border-radius: 2px; }

.sd-dt-body { padding: var(--sp-16); display: flex; flex-direction: column; gap: var(--sp-14, 14px); }
.sd-dt-top { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); padding: var(--sp-12) var(--sp-16); border-radius: var(--el-border-radius-base); background: var(--c-brand-soft); }
.sd-dt-name { font-size: 16px; font-weight: var(--fw-bold); }
.sd-dt-rate { font-size: 26px; font-weight: var(--fw-bold); }
.sd-hint { font-size: 11px; color: var(--el-text-color-secondary); }
.sd-kv-list { display: flex; flex-direction: column; }
.sd-kv { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8); padding: 6px 0; border-bottom: var(--bw) solid var(--el-fill-color-light); font-size: var(--el-font-size-extra-small); }
.sd-kv:last-child { border-bottom: none; }
.sd-kv span { color: var(--el-text-color-secondary); }
.sd-kv b { font-weight: var(--fw-bold); }
.sd-kv b.is-warn { color: var(--warn); }
.sd-dt-sec { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-bold); color: var(--el-text-color-secondary); margin-bottom: var(--sp-8); }
.sd-std-chips { display: flex; gap: var(--sp-6); flex-wrap: wrap; }
.sd-std-chip { padding: 2px var(--sp-8); border-radius: var(--r-pill); background: var(--el-fill-color-lighter); color: var(--el-text-color-regular); font-size: 11px; }
.sd-std-chip b { color: var(--el-text-color-primary); }
.sd-dt-note { font-size: 11px; color: var(--warn); line-height: var(--lh-normal); }
.sd-dt-cta { display: flex; gap: var(--sp-8); flex-wrap: wrap; padding-top: var(--sp-12); border-top: var(--bw) solid var(--el-fill-color-light); }

/* 明细表：细分割线、无网格与斑马纹、克制的合计行强调 */
.sd-table-panel, .sd-rider-body {
  flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden;
}
.sd-table-fill {
  flex: 1; min-height: 300px; display: flex; flex-direction: column;
  padding: 0 var(--sp-8) var(--sp-8); box-sizing: border-box;
}
.sd-rider-body .sd-table-fill { min-height: 340px; }
.sd-table {
  width: 100%; min-width: 0; flex: 1;
  font-variant-numeric: tabular-nums;
}
.sd-table :deep(.el-table__inner-wrapper::before) { display: none; }
.sd-table :deep(.el-table__header-wrapper th.el-table__cell) {
  background: var(--el-bg-color); color: var(--el-text-color-secondary);
  border-bottom: var(--bw) solid var(--sd-line);
}
.sd-table :deep(.el-table__body-wrapper td.el-table__cell) {
  border-bottom: var(--bw) solid color-mix(in srgb, var(--sd-line) 70%, transparent);
}
.sd-table :deep(.el-table__body td.sd-station-col .cell) {
  white-space: normal; line-height: 1.4; overflow-wrap: anywhere;
}
.sd-table :deep(.el-table__body tr:last-child td.el-table__cell) { border-bottom: none; }
.sd-table :deep(.el-table__body tr:hover > td.el-table__cell) {
  background: color-mix(in srgb, var(--c-brand) 4%, transparent) !important;
}
.sd-table :deep(.el-table__header-wrapper th.el-table__cell .cell) {
  position: relative; white-space: nowrap; text-align: center;
}
/* 排序图标绝对定位到单元格右侧，不占用文本宽度，表头文字严格居中；
   opacity 占位不塌陷，仅当前排序列显示方向箭头，避免切换排序时抖动 */
.sd-table :deep(.el-table__header th.el-table__cell .caret-wrapper) {
  position: absolute; right: 4px; top: 50%; transform: translateY(-50%);
  display: inline-flex; opacity: 0;
}
.sd-table :deep(.el-table__header th.el-table__cell.ascending .caret-wrapper),
.sd-table :deep(.el-table__header th.el-table__cell.descending .caret-wrapper) { opacity: 1; }
.sd-table :deep(.el-table__header .sort-caret) { border-width: 4px; }
.sd-table :deep(.el-table__header .sort-caret.ascending) { top: -2px; border-bottom-color: var(--el-color-info-light-5); }
.sd-table :deep(.el-table__header .sort-caret.descending) { bottom: -2px; border-top-color: var(--el-color-info-light-5); }
.sd-table :deep(.el-table__header th.el-table__cell.ascending .sort-caret.ascending) { border-bottom-color: var(--c-brand); }
.sd-table :deep(.el-table__header th.el-table__cell.descending .sort-caret.descending) { border-top-color: var(--c-brand); }
.sd-table :deep(.el-table__header th.el-table__cell.ascending .sort-caret.descending),
.sd-table :deep(.el-table__header th.el-table__cell.descending .sort-caret.ascending) { display: none; }
.sd-table :deep(tr.sd-total-row > td.el-table__cell),
.sd-table :deep(tr.sd-total-row:hover > td.el-table__cell) {
  background: transparent !important;
  border-top: var(--bw) solid var(--el-border-color);
  font-weight: var(--fw-semibold);
}
.sd-table :deep(tr.sd-total-row > td.el-table__cell > .cell) { text-align: center; }
.sd-warn { color: var(--bad); font-weight: var(--fw-semibold); }
.rate-good { color: var(--ok); }
.rate-mid { color: var(--warn); }
.rate-bad { color: var(--bad); }
.sd-zero-gray { color: var(--el-text-color-placeholder); }

/* 骑手看板 */
.sd-filter { gap: var(--sp-8); }
.sd-filter-name { width: 168px; }
.sd-filter-std { width: 140px; }
.sd-filter-online { width: 132px; }
.sd-rider-body :deep(.el-table__body .cell) { white-space: nowrap; }
.sd-sched-tag { margin-left: 6px; vertical-align: middle; font-size: 11px; height: 18px; line-height: 16px; padding: 0 5px; }
.sd-pager { flex: none; padding: 0 var(--sp-12) var(--sp-12); display: flex; justify-content: flex-end; flex-wrap: wrap; row-gap: var(--sp-8); min-width: 0; }
.col-set { display: flex; flex-direction: column; gap: 12px; }
.col-set-group { display: flex; flex-direction: column; gap: 4px; }
.col-set-gname { font-size: var(--el-font-size-extra-small); font-weight: var(--fw-semibold); color: var(--el-text-color-secondary); margin-bottom: 2px; }
.col-set-tip { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); line-height: 1.4; }

/* 骨架屏 */
.sd-skeleton { display: flex; flex-direction: column; gap: var(--sp-12); flex: none; }
.sd-sk-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-12); }
.sd-sk-card, .sd-sk-panel {
  background: linear-gradient(90deg, var(--el-fill-color-light) 25%, var(--el-fill-color-lighter) 50%, var(--el-fill-color-light) 75%);
  background-size: 200% 100%; animation: sd-shimmer 1.4s ease-in-out infinite;
}
.sd-sk-card { height: 108px; border-radius: var(--r-modal); }
.sd-sk-panel { height: 240px; border-radius: var(--r-modal); }
@keyframes sd-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

@media (max-width: 1279px) {
  .sd-board { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 1080px) {
  .sd-hero { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .sd-st-row { grid-template-columns: minmax(90px, 1fr) minmax(120px, 1.4fr) 72px; }
  .sd-st-badge { display: none; }
}
@media (max-width: 680px) {
  .sd { padding: var(--sp-12); gap: var(--sp-12); }
  .sd-title { font-size: 19px; }
  .sd-dt-top { flex-direction: column; align-items: flex-start; }
  .sd-st-row { grid-template-columns: minmax(90px, 1fr) auto; }
  .sd-st-row > :nth-child(2) { display: none; }
  .sd-sk-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) {
  .sd-live.is-busy .sd-live-dot, .sd-sk-card, .sd-sk-panel { animation: none; }
  .sd-st-row { transition: none; }
}
</style>
