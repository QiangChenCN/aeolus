<template>
  <div class="dv">
    <div v-if="!tableOnly" class="dv-page-header">
      <div class="dv-header">
        <h1 class="v-title">{{ props.initialMode === 'history' ? '服务质量（历史）' : '服务质量' }}</h1>
        <el-button
        v-if="props.initialMode !== 'today'"
        size="small"
        class="dv-filter-btn"
        :class="{ 'is-active': filterOpen || hasActiveFilter }"
        @click="filterOpen = !filterOpen"
      >
        <el-icon><Filter /></el-icon>
        <span>筛选 · {{ filterSummary }}</span>
        <el-icon class="dv-filter-caret" :class="{ 'is-open': filterOpen }"><ArrowDown /></el-icon>
      </el-button>
      <el-segmented v-model="metricView" size="small" class="dv-metric-seg" :options="[
        { label: '得分', value: 'score' },
        { label: '达成', value: 'rate' },
        { label: '订单', value: 'order' },
      ]" />
      <div class="dv-refresh-group">
        <div class="dv-refresh-row">
        <el-popover
          v-if="!isHistory && canAutoRefresh"
          v-model:visible="intervalPopoverVisible"
          placement="bottom"
          trigger="click"
          :width="200"
        >
          <template #reference>
            <el-button size="small" class="dv-interval-btn" :class="{ 'is-off': !autoRefresh }">
              {{ refreshChipText }}
              <el-icon class="dv-filter-caret" :class="{ 'is-open': intervalPopoverVisible }"><ArrowDown /></el-icon>
            </el-button>
          </template>
          <div class="dv-interval-title">自动刷新</div>
          <el-radio-group size="small" v-model="refreshMode" class="dv-interval-options">
            <el-radio value="off" class="dv-interval-off">关闭自动刷新</el-radio>
            <el-radio value="300">5 分钟</el-radio>
            <el-radio value="600">10 分钟</el-radio>
            <el-radio value="900">15 分钟</el-radio>
          </el-radio-group>
          <el-text type="info" size="small" class="dv-interval-hint">关闭后仅可手动刷新；SSE 在线时由服务端调度</el-text>
        </el-popover>
        <el-button size="small" v-perm="refreshPerm" :loading="loading" :disabled="isHistory || (!autoRefresh && cooldownRemaining > 0)" class="dv-refresh-btn" @click="load(false, true, true)">
          <template v-if="isHistory">
            历史只读
          </template>
          <template v-else-if="autoRefresh">
            <span class="dv-cd">（{{ countdown }}s）</span>
          </template>
          <template v-else-if="cooldownRemaining > 0">
            <span class="dv-cd">（{{ cooldownRemaining }}s）</span>
          </template>
          <template v-else>
            <el-icon><Refresh /></el-icon>刷新
          </template>
        </el-button>
        </div>
        <el-text v-if="!isHistory && lastUpdated" type="info" size="small" class="dv-updated">
          更新时间 {{ lastUpdated }}
        </el-text>
        <el-text v-else-if="isHistory" type="info" size="small" class="dv-updated">
          数据区间 {{ rangeLabel }}
        </el-text>
      </div>
      </div>
    </div>
    <div class="dv-page-body">
      <div v-if="!tableOnly && filterOpen && props.initialMode !== 'today'" class="dv-filter-panel">
      <div class="dv-filter-item">
        <span class="dv-filter-label">站点</span>
        <el-select size="small" v-model="teamSel" class="dv-sel" placeholder="站点" @change="load">
          <el-option label="全部站点" value="__all__" />
          <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="t.id" />
        </el-select>
      </div>
      <div class="dv-filter-item">
        <span class="dv-filter-label">日期</span>
        <div class="dv-range-wrap">
          <el-date-picker
            size="small"
            v-model="dateRange"
            type="daterange"
            value-format="YYYY-MM-DD"
            :clearable="false"
            unlink-panels
            range-separator="~"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            :shortcuts="dateShortcuts"
            :disabled-date="disableFutureDate"
          />
        </div>
      </div>
      <el-text type="info" size="small" class="dv-filter-hint">今天 = 实时自动刷新 · 历史区间只读</el-text>
      <el-button link type="primary" size="small" class="dv-filter-reset" @click="resetFilter">重置</el-button>
    </div>

    <template v-if="!tableOnly">
      <el-alert v-if="hasError" type="error" :closable="false" show-icon class="dv-hint">
        {{ errorMsg || '考核数据读取失败，请稍后重试' }}
      </el-alert>
      <el-alert v-else-if="needRefresh" type="info" :closable="false" show-icon class="dv-hint">
        {{ noDataNote || '当前站点今日运单明细尚未落盘，请点本看板「刷新」拉取运单明细' }}
      </el-alert>
      <el-alert v-else-if="dataNote" type="warning" :closable="false" show-icon class="dv-hint">{{ dataNote }}</el-alert>
      <el-alert v-else-if="refreshNote" type="error" :closable="false" show-icon class="dv-hint">{{ refreshNote }}</el-alert>
      <el-alert v-else-if="isHistory && periodNote" type="info" :closable="false" show-icon class="dv-hint">{{ periodNote }}</el-alert>
    </template>

    <!-- KPI 汇总卡片（随选中站点聚合，全部站点=各站求和后重算比率） -->
    <div v-if="!tableOnly && cards.length" class="dv-cards">
        <el-card
          v-for="c in cards"
          :key="c.label"
          class="dv-card"
          :class="c.cls"
          shadow="never"
        >
          <el-statistic
            :title="c.label"
            :value="c.value"
            :formatter="(v) => cardFmt(v, c)"
            :suffix="c.none ? '' : c.suffix"
          />
          <!-- 环比行（较昨日）：当前数值用「-」占位，后续接入昨日数据后由 cards 的 delta 给出 -->
          <span v-if="c.delta" class="dv-card-delta" :class="c.deltaCls">{{ c.delta }}</span>
        </el-card>
      </div>

      <!-- 日达成纯表格模式：固定 16 列，顺序与业务口径一致 -->
      <div class="dv-table-wrap">
      <el-table
        v-if="tableOnly"
        v-loading="loading"
        :data="rows"
        size="small"
        stripe
        class="dv-table--day"
        :empty-text="isHistory ? '该区间暂无历史数据（历史明细自启用日起按日落库累积）' : '暂无实时数据'"
      >
        <el-table-column prop="stat_date" label="日期" min-width="112" fixed sortable>
          <template #default="{ row }">
            <span class="dv-group-cell">{{ row.stat_date || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="team_id" label="站点ID" min-width="100" sortable />
        <el-table-column prop="team_name" label="站点名称" :min-width="teamNameMinWidth" sortable className="dv-col-team" />
        <el-table-column prop="date_type" label="日期分层" min-width="100" align="center" sortable :formatter="dateTypeText" />
        <el-table-column prop="weather_level" label="天气分层" min-width="100" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-tag v-if="row.weather_level" :type="weatherTagType(row.weather_level)" size="small" effect="light">{{ row.weather_level }}</el-tag>
            <span v-else class="dv-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column prop="pushed_order_volume" label="推单量" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.pushed_order_volume) === 0 }">{{ num(row.pushed_order_volume) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="delivery_completed" label="完成单量" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.delivery_completed) === 0 }">{{ num(row.delivery_completed) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="cancel_liable" label="物流责未完成单" min-width="110" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.cancel_liable) === 0 }">{{ num(row.cancel_liable) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="early_delivered" label="提前点送达不满意单" min-width="140" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.early_delivered) === 0 }">{{ num(row.early_delivered) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="bad_review" label="差评单" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.bad_review) === 0 }">{{ num(row.bad_review) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="complaint" label="投诉单" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.complaint) === 0 }">{{ num(row.complaint) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="claim" label="索赔单" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.claim) === 0 }">{{ num(row.claim) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="t8_timeout" label="T8超时单" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.t8_timeout) === 0 }">{{ num(row.t8_timeout) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="avg_compound_overtime_sec" label="单均复合超时时长" min-width="130" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.avg_compound_overtime_sec) === 0 }">{{ fmtMin(row.avg_compound_overtime_sec) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="gaobi_order" label="高比单T8超时单" min-width="130" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.gaobi_order) === 0 }">{{ num(row.gaobi_order) }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="gaobi_cancel_liable" label="高比单物流责未完成单" min-width="150" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.gaobi_cancel_liable) === 0 }">{{ num(row.gaobi_cancel_liable) }}</el-text>
          </template>
        </el-table-column>
      </el-table>
      <!-- 站点明细对比表（列可排序，默认按推配送单量降序） -->
      <el-table
        v-else
        v-loading="loading"
        :data="rows"
        size="small"
        stripe
        class="dv-table"
        :empty-text="isHistory ? '该区间暂无历史数据（历史明细自启用日起按日落库累积）' : '暂无实时数据'"
      >
        <el-table-column v-if="props.groupBy" :prop="groupColumnProp" :label="groupColumnLabel" min-width="112" fixed sortable className="dv-col-group">
          <template #default="{ row }">
            <span class="dv-group-cell">{{ row.group_label || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column prop="team_name" label="站点" :min-width="teamNameMinWidth" fixed sortable className="dv-col-team" />
        <el-table-column prop="pushed_order_volume" label="推配送单量" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.pushed_order_volume) === 0 }">{{ row.pushed_order_volume }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="delivery_completed" label="配送完成单" sortable className="dv-hd-theme">
          <template #default="{ row }">
            <el-text :class="{ 'dv-zero': num(row.delivery_completed) === 0 }">{{ row.delivery_completed }}</el-text>
          </template>
        </el-table-column>
        <el-table-column prop="weather_level" label="天气等级" sortable :sort-method="weatherSort" min-width="110" className="dv-hd-theme">
          <template #default="{ row }">
            <el-tag v-if="row.weather_level" :type="weatherTagType(row.weather_level)" size="small" effect="light">{{ row.weather_level }}</el-tag>
            <span v-else class="dv-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column prop="adverse_ratio" label="恶单占比" sortable min-width="100" className="dv-grp-end dv-hd-theme">
          <template #default="{ row }">
            <span v-if="row.adverse_ratio != null" :class="adverseRatioCls(row.adverse_ratio)">{{ fmtRatio(row.adverse_ratio) }}%</span>
            <span v-else class="dv-muted">—</span>
          </template>
        </el-table-column>
        <el-table-column v-if="metricView === 'score'" label="预估得分" className="dv-grp-score">
          <el-table-column label="总分" align="center" sortable :sort-method="rateSort('total_score')" className="dv-g-score dv-g-total">
            <template #default="{ row }">
              <div class="score-bg">
                <el-text :class="['rt', { 'dv-zero': num(row.total_score) === 0 }]">{{ fmtMin(row.total_score) }}</el-text>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="T8准时率得分" align="center" sortable :sort-method="rateSort('t8_ontime_score')" className="dv-g-score">
            <template #default="{ row }">
              <el-text :class="['rt', { 'dv-zero': num(row.t8_ontime_score) === 0, 'is-bad': scoreBelowFull(row.t8_ontime_score) }]">{{ fmtMin(row.t8_ontime_score) }}</el-text>
            </template>
          </el-table-column>
          <el-table-column label="物流妥投率得分" align="center" sortable :sort-method="rateSort('fulfillment_score')" className="dv-g-score">
            <template #default="{ row }">
              <el-text :class="['rt', { 'dv-zero': num(row.fulfillment_score) === 0, 'is-bad': scoreBelowFull(row.fulfillment_score) }]">{{ fmtMin(row.fulfillment_score) }}</el-text>
            </template>
          </el-table-column>
          <el-table-column label="不满意得分" align="center" sortable :sort-method="rateSort('unsat_score')" className="dv-g-score">
            <template #default="{ row }">
              <el-text :class="['rt', { 'dv-zero': num(row.unsat_score) === 0, 'is-bad': scoreBelowFull(row.unsat_score) }]">{{ fmtMin(row.unsat_score) }}</el-text>
            </template>
          </el-table-column>
          <el-table-column label="复合超时时长得分" align="center" sortable :sort-method="rateSort('compound_overtime_score')" className="dv-g-score">
            <template #default="{ row }">
              <el-text :class="['rt', { 'dv-zero': num(row.compound_overtime_score) === 0, 'is-bad': scoreBelowFull(row.compound_overtime_score) }]">{{ fmtMin(row.compound_overtime_score) }}</el-text>
            </template>
          </el-table-column>
          <template v-if="showExtendedMetrics">
            <el-table-column label="电联率得分" align="center" sortable :sort-method="rateSort('call_rate_score')" className="dv-g-score">
              <template #default="{ row }">
                <el-text :class="['rt', { 'dv-zero': num(row.call_rate_score) === 0, 'is-bad': scoreBelowFull(row.call_rate_score) }]">{{ fmtMin(row.call_rate_score) }}</el-text>
              </template>
            </el-table-column>
            <el-table-column label="IM及时回复率得分" align="center" sortable :sort-method="rateSort('im_reply_rate_score')" className="dv-g-score">
              <template #default="{ row }">
                <el-text :class="['rt', { 'dv-zero': num(row.im_reply_rate_score) === 0, 'is-bad': scoreBelowFull(row.im_reply_rate_score) }]">{{ fmtMin(row.im_reply_rate_score) }}</el-text>
              </template>
            </el-table-column>
            <el-table-column label="商家拜访率得分" align="center" sortable :sort-method="rateSort('visit_rate_score')" className="dv-g-score">
              <template #default="{ row }">
                <el-text :class="['rt', { 'dv-zero': num(row.visit_rate_score) === 0, 'is-bad': scoreBelowFull(row.visit_rate_score) }]">{{ fmtMin(row.visit_rate_score) }}</el-text>
              </template>
            </el-table-column>
          </template>
        </el-table-column>
        <el-table-column v-if="metricView === 'rate'" label="达成率" className="dv-grp-rate">
          <el-table-column label="T8准时率" align="center" sortable :sort-method="rateSort('t8_ontime_rate')" className="dv-g-rate">
            <template #default="{ row }">
              <span class="rt" :class="targetCls(row.t8_ontime_rate, row.t8_ontime_tiers, 'pos', row.tier_scores && row.tier_scores.ontime_rate)">{{ fmtRate(row.t8_ontime_rate, 2) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="物流妥投率" align="center" sortable :sort-method="rateSort('fulfillment_rate')" min-width="96" className="dv-g-rate dv-nowrap">
            <template #default="{ row }">
              <span class="rt" :class="targetCls(row.fulfillment_rate, row.fulfillment_tiers, 'pos', row.tier_scores && row.tier_scores.delivery_rate)">{{ fmtRate(row.fulfillment_rate) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="不满意率" align="center" sortable :sort-method="rateSort('unsat_rate')" className="dv-g-rate">
            <template #default="{ row }">
              <span class="rt" :class="targetCls(row.unsat_rate, row.unsat_tiers, 'neg', row.tier_scores && row.tier_scores.unsat_rate)">{{ fmtRate(row.unsat_rate) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="复合超时时长(秒)" align="center" sortable :sort-method="rateSort('avg_compound_overtime_sec')" className="dv-g-rate">
            <template #default="{ row }">
              <el-text :class="['rt', targetCls(row.avg_compound_overtime_sec, row.compound_tiers, 'neg', row.tier_scores && row.tier_scores.compound_overtime), { 'dv-zero': num(row.avg_compound_overtime_sec) === 0 }]">{{ fmtMin(row.avg_compound_overtime_sec) }}</el-text>
            </template>
          </el-table-column>
          <template v-if="showExtendedMetrics">
            <el-table-column label="电联率" align="center" sortable :sort-method="rateSort('call_rate')" className="dv-g-rate">
              <template #default="{ row }">
                <span class="rt" :class="targetCls(row.call_rate, row.call_rate_tiers, 'pos', row.tier_scores && row.tier_scores.call_rate)">{{ fmtRate(row.call_rate) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="IM及时回复率" align="center" sortable :sort-method="rateSort('im_reply_rate')" className="dv-g-rate">
              <template #default="{ row }">
                <span class="rt" :class="targetCls(row.im_reply_rate, row.im_reply_rate_tiers, 'pos', row.tier_scores && row.tier_scores.im_reply_rate)">{{ fmtRate(row.im_reply_rate) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="商家拜访率" align="center" sortable :sort-method="rateSort('visit_rate')" className="dv-g-rate">
              <template #default="{ row }">
                <span class="rt" :class="targetCls(row.visit_rate, row.visit_rate_tiers, 'pos', row.tier_scores && row.tier_scores.visit_rate)">{{ fmtRate(row.visit_rate) }}</span>
              </template>
            </el-table-column>
          </template>
        </el-table-column>
        <el-table-column v-if="metricView === 'order'" label="违规运单" className="dv-grp-other">
          <el-table-column prop="early_delivered" label="提前点送达" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.early_delivered) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTo(row, 'early_delivered')" :title="'查看「' + row.team_name + '」的 ' + row.early_delivered + ' 单提前点送达（违规处罚看板）'">{{ row.early_delivered }}</span>
              <el-text v-else :class="{ 'dv-zero': true }">0</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="t8_timeout" label="T8超时" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.t8_timeout) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTimeout(row, 't8_timeout')" :title="'查看「' + row.team_name + '」的 ' + row.t8_timeout + ' 单 T8 超时（配送超时看板·运单明细）'">{{ row.t8_timeout }}</span>
              <el-text v-else :class="{ 'dv-zero': num(row.t8_timeout) === 0 }">{{ row.t8_timeout }}</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="gaobi_order" label="高比单T8超时" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.gaobi_order) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTimeout(row, 'gaobi_order')" :title="'查看「' + row.team_name + '」的 ' + row.gaobi_order + ' 单高比单 T8 超时（配送超时看板·运单明细，按是否高比单过滤）'">{{ row.gaobi_order }}</span>
              <el-text v-else :class="{ 'dv-zero': num(row.gaobi_order) === 0 }">{{ row.gaobi_order }}</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="false_report_slow_unfinished" label="虚假报备商户出餐慢取消" sortable className="dv-col-fake dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.false_report_slow_unfinished) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTo(row, 'false_report_slow_unfinished')" :title="'查看「' + row.team_name + '」的 ' + row.false_report_slow_unfinished + ' 单违规取消（违规处罚看板，按违规类型=违规取消；含虚假报备，可再按违规原因手筛）'">{{ row.false_report_slow_unfinished }}</span>
              <el-text v-else :class="{ 'dv-zero': true }">0</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="cancel_liable" label="物流责取消" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.cancel_liable) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTo(row, 'cancel_liable')" :title="'查看「' + row.team_name + '」的 ' + row.cancel_liable + ' 单物流责取消（违规处罚看板）'">{{ row.cancel_liable }}</span>
              <el-text v-else :class="{ 'dv-zero': true }">0</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="gaobi_cancel_liable" label="高比单物流责取消" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.gaobi_cancel_liable) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTo(row, 'gaobi_cancel_liable')" :title="'查看「' + row.team_name + '」的 ' + row.gaobi_cancel_liable + ' 单物流责取消（违规处罚看板，按违规分类=取消；无法在处罚看板再按高比单细分）'">{{ row.gaobi_cancel_liable }}</span>
              <el-text v-else :class="{ 'dv-zero': true }">0</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="complaint" label="投诉" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.complaint) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTo(row, 'complaint')" :title="'查看「' + row.team_name + '」的 ' + row.complaint + ' 单投诉（违规处罚看板）'">{{ row.complaint }}</span>
              <el-text v-else :class="{ 'dv-zero': true }">0</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="bad_review" label="差评" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.bad_review) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTo(row, 'bad_review')" :title="'查看「' + row.team_name + '」的 ' + row.bad_review + ' 单差评（违规处罚看板）'">{{ row.bad_review }}</span>
              <el-text v-else :class="{ 'dv-zero': true }">0</el-text>
            </template>
          </el-table-column>
          <el-table-column prop="claim" label="索赔" sortable className="dv-g-other">
            <template #default="{ row }">
              <span v-if="num(row.claim) > 0" class="dv-drill" role="button" tabindex="0" @keydown.enter.prevent="$event.target.click()" @click="drillTo(row, 'claim')" :title="'查看「' + row.team_name + '」的 ' + row.claim + ' 单索赔（违规处罚看板）'">{{ row.claim }}</span>
              <el-text v-else :class="{ 'dv-zero': true }">0</el-text>
            </template>
          </el-table-column>
        </el-table-column>
      </el-table>
      </div>
    </div>
      </div>
      </template>

<script setup>
import useServiceQualityData from './use-service-quality-data.js';

const props = defineProps({
  initialMode: { type: String, default: 'today' },
  showExtendedMetrics: { type: Boolean, default: true },
  groupBy: { type: String, default: '' },
  tableOnly: { type: Boolean, default: false },
});

const {
  canAutoRefresh, drillTo, drillTimeout,
  teams, teamSel, filterOpen, metricView, teamsCfg, teamsLoadError, teamsCfgLoadError,
  teamOptions, currentTeamIds, emptyTeamIdsMessage,
  rows, loading, loaded, attempted, lastUpdated,
  autoRefresh, intervalSec, intervalPopoverVisible, refreshChipText, refreshMode,
  countdown, sseConnected, cooldownRemaining,
  noData, noDataNote, hasError, errorMsg, needRefresh, dataNote, refreshNote,
  agg, cards, groupColumnLabel, groupColumnProp, dateTypeText, teamNameMinWidth,
  sqTargets, sqDateOverrides, sqTierScores, WEATHER_KEY_MAP,
  resolveDateType, metricTiers, worstWeatherKey,
  dateRange, rangeStart, rangeEnd, isHistory, refreshPerm, rangeLabel,
  hasActiveFilter, filterSummary, resetFilter, dateShortcuts, disableFutureDate,
  loadSqTargets, periodNote, load, onAutoToggle, applyPoll, initSse, stopPoll,
} = useServiceQualityData(props);
</script>

<style scoped>
.dv { --el-component-size: var(--el-component-size-small); padding: var(--sp-20); display: flex; flex-direction: column; height: 100%; box-sizing: border-box; overflow: hidden; }
.dv :deep(.el-text) { font-size: var(--el-font-size-small); }
/* 页面不再套大卡片：头部固定，内容区承担剩余高度并独立滚动 */
.dv-page-header { flex: none; padding-bottom: var(--sp-12); }
.dv-page-body { flex: 1; min-height: 0; overflow: auto; }
/* 标题与刷新操作保持首行，筛选按钮与指标分段器同处第二行（左右分布） */
.dv-header { display: grid; grid-template-columns: auto 1fr; align-items: center; column-gap: var(--sp-12); row-gap: var(--sp-12); }
.dv-header .v-title { grid-column: 1; grid-row: 1; }
.dv-header .dv-filter-btn { grid-column: 1; grid-row: 2; justify-self: start; }
.dv-header .dv-metric-seg { grid-column: 2; grid-row: 2; justify-self: end; }
.dv-header .dv-refresh-group { grid-column: 2; grid-row: 1; justify-self: end; }
.v-title { margin: 0; font-size: var(--el-font-size-extra-large); white-space: nowrap; }
.dv-sel { width: 160px; }
/* 防窄屏被拉伸。 */
.dv-range-wrap { flex: 0 0 auto; }
/* daterange 宽度由全局 element-overrides.css 的 --el-date-editor-daterange-width 统一控制 */
/* 筛选按钮 + 行内展开面板：按钮常驻工具栏，面板落在 header 下方，不与日期选择器浮层嵌套 */
.dv-filter-btn { display: inline-flex; align-items: center; gap: var(--sp-4); white-space: nowrap; }
.dv-filter-btn.is-active { border-color: var(--el-color-primary); color: var(--el-color-primary); }
.dv-filter-caret { margin-left: var(--sp-2); transition: transform 0.18s ease; }
.dv-filter-caret.is-open { transform: rotate(180deg); }
/* 自动刷新：常驻 chip 显示当前模式，开关与间隔统一收进 popover */
.dv-interval-btn { display: inline-flex; align-items: center; gap: var(--sp-4); white-space: nowrap; }
.dv-interval-btn.is-off { color: var(--el-text-color-secondary); }
.dv-interval-title { font-weight: var(--fw-bold); margin-bottom: var(--sp-8); }
.dv-interval-off { color: var(--el-text-color-secondary); }
.dv-interval-options { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-4); }
.dv-interval-hint { display: block; margin-top: var(--sp-8); line-height: 1.4; }
.dv-filter-panel {
  display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-12);
  margin-bottom: var(--sp-12); padding: var(--sp-12) var(--sp-16);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-lighter);
}
.dv-filter-item { display: flex; align-items: center; gap: var(--sp-8); }
.dv-filter-label { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); white-space: nowrap; }
.dv-filter-hint { white-space: nowrap; }
.dv-filter-reset { margin-left: auto; }
/* 自动/手动开关 + 刷新按钮同一行，下方更新时间：整体右对齐 */
.dv-refresh-group { flex: 0 0 auto; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.dv-refresh-row { display: flex; align-items: center; gap: var(--sp-12); }
.dv-updated { white-space: nowrap; }
.dv-hint { margin-bottom: var(--sp-12); }


/* ── KPI 汇总卡片（el-card + el-statistic 统计卡片）──── */
.dv-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--sp-12); margin-bottom: var(--sp-16); }
/* el-card 自带边框/圆角/背景（与设计令牌一致），仅去掉默认阴影、把默认 20px 内边距压回 16px；
   卡片内容整体居中（标题、数值、后续的环比行都跟着居中） */
.dv-card :deep(.el-card__body) { padding: var(--sp-16); text-align: center; }
/* 标题（标签）在上、数值在下：EP 默认顺序，也便于后续在数值下方加「环比」行 */
.dv-card :deep(.el-statistic__head) { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.dv-card :deep(.el-statistic__content) { font-size: 24px; font-weight: var(--fw-bold); color: var(--el-color-primary); line-height: 1.2; }
/* 配色挂在整个 content 上而非只挂数值：EP 把「%」拆成了独立的 .el-statistic__suffix
   （自身无 color、靠继承），只染 __number 会让 % 保持父级主色，与数值不同色 */
.dv-card.is-ok :deep(.el-statistic__content) { color: var(--ok, #2e7d32); }
.dv-card.is-warn :deep(.el-statistic__content) { color: var(--warn, #ed6c02); }
.dv-card.is-bad :deep(.el-statistic__content) { color: var(--danger, #d32f2f); }
.dv-card.is-none :deep(.el-statistic__content) { color: var(--el-text-color-secondary); }
.dv-card.is-deep :deep(.el-statistic__content) { color: var(--danger-deep, #b71c1c); }
.dv-card.is-zero :deep(.el-statistic__content) { color: var(--el-text-color-placeholder); }
/* 环比行（较昨日）：数值下方一行小字；颜色由调用方按指标语义传 is-good / is-bad */
.dv-card-delta { display: block; margin-top: 4px; font-size: var(--el-font-size-extra-small); font-weight: var(--fw-normal); color: var(--el-text-color-secondary); }
.dv-card-delta.is-good { color: var(--ok, #2e7d32); }
.dv-card-delta.is-bad { color: var(--danger, #d32f2f); }

/* ── 比率单元格 ──────────────────────────────── */
.rt { font-weight: var(--fw-bold); }
/* 非百分比数值为 0 时置灰（配合单元格内 el-text 使用） */
.dv-zero { color: var(--el-text-color-placeholder); }
/* 违规计数可下钻：>0 时显示为蓝色可点击链接，hover 加下划线 */
.dv-drill {
  color: var(--el-color-primary);
  cursor: pointer;
  font-weight: var(--fw-semibold);
}
.dv-drill:hover { text-decoration: underline; }
.dv-muted { color: var(--el-text-color-secondary); }
.dv-ratio-ok { color: var(--el-text-color-regular); }
.dv-ratio-warn { color: var(--el-color-warning); font-weight: var(--fw-semibold); }
.dv-ratio-danger { color: var(--el-color-danger); font-weight: var(--fw-semibold); }
/* 三组指标分组区分：组边界列加竖向分隔线；一级/二级表头统一 9 级主题色，文字用主色 */
.dv-table :deep(.dv-grp-score) .cell { color: var(--el-color-primary); font-weight: 700; }
.dv-table :deep(.dv-grp-rate) .cell { color: var(--el-color-primary); font-weight: 700; }
.dv-table :deep(.dv-grp-other) .cell { color: var(--el-color-primary); font-weight: 700; }
/* —— 二级表头（统一 9 级主题色） —— */
.dv-table :deep(.el-table__header-wrapper tr th.dv-g-score),
.dv-table :deep(.el-table__header-wrapper tr th.dv-g-rate),
.dv-table :deep(.el-table__header-wrapper tr th.dv-g-other) { background-color: var(--el-color-primary-light-9); }
/* 数据内容区不铺自定义背景色；总分列仅保留定位与文字居中 */
.dv-table :deep(.el-table__body-wrapper td.dv-g-total) { position: relative; }
.score-bg { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
.rt.is-ok { color: var(--ok, #2e7d32); }
.rt.is-warn { color: var(--warn, #ed6c02); }
.rt.is-bad { color: var(--danger, #d32f2f); }
.rt.is-none { color: var(--el-text-color-secondary); font-weight: var(--fw-normal); }
.rt.is-deep { color: var(--danger-deep, #b71c1c); }

.dv-table { border-radius: var(--el-border-radius-base); width: 100%; }
/* 日达成表格：表头沿用 Element Plus 默认样式，仅收紧字号以匹配 small */
.dv-table--day { width: 100%; font-size: var(--el-font-size-small); }
.dv-table--day :deep(.el-table__cell .cell) { font-size: var(--el-font-size-small); }
/* 表头不换行、不省略：长表头由列的 min-width 撑开 */
.dv-table--day :deep(.el-table__header-wrapper th.el-table__cell .cell),
.dv-table--day :deep(.el-table__fixed-header-wrapper th.el-table__cell .cell) {
  white-space: nowrap;
  overflow: visible;
  text-overflow: clip;
}
/* 排序图标收敛：未排序列不占位，排序列缩小以适配 small 字号 */
.dv-table--day :deep(.caret-wrapper) { display: none; }
.dv-table--day :deep(th.ascending .caret-wrapper),
.dv-table--day :deep(th.descending .caret-wrapper) { display: inline-flex; transform: scale(0.8); }
/* 表头随卡片 body 滚动时吸顶（无需固定表格高度，保留自然行数） */
.dv-table :deep(.el-table__header-wrapper) { position: sticky; top: 0; z-index: 3; background: var(--el-fill-color-blank); }
/* 显式去掉所有列间竖边框（含固定列右侧分隔线/阴影），仅保留横向行线 */
.dv-table :deep(.el-table__cell),
.dv-table :deep(.el-table-fixed-column--left.is-last-column.el-table__cell),
.dv-table :deep(.el-table-fixed-column--right.is-first-column.el-table__cell) { border-right: none !important; }
.dv-table :deep(.el-table-fixed-column--left.is-last-column:before),
.dv-table :deep(.el-table-fixed-column--right.is-first-column:before) { box-shadow: none !important; }
/* 表格容器随表格内容自然撑高；不设固定高度 */
.dv-table-wrap { width: 100%; }

/* ── 表头填充主题色（降一级：primary-light-9 + 深蓝文字/箭头保证对比）──── */
.dv-table :deep(.el-table__header-wrapper th.el-table__cell),
.dv-table :deep(.el-table__fixed-header-wrapper th.el-table__cell) {
  background-color: var(--el-color-primary-light-9);
}
.dv-table :deep(.el-table__header-wrapper th.el-table__cell .cell),
.dv-table :deep(.el-table__fixed-header-wrapper th.el-table__cell .cell) {
  color: var(--el-color-primary);
  font-weight: var(--fw-semibold);
}
/* 表头网线加深：列间竖向分隔更明显（仅作用于表头，不改动 body 网格） */
.dv-table :deep(.el-table__header-wrapper th.el-table__cell),
.dv-table :deep(.el-table__fixed-header-wrapper th.el-table__cell) {
  border-color: var(--el-border-color);
}
/* 排序箭头在浅色表头上改为主色，保证可见 */
.dv-table :deep(.el-table__header .sort-caret.ascending) { border-bottom-color: var(--el-color-primary); }
.dv-table :deep(.el-table__header .sort-caret.descending) { border-top-color: var(--el-color-primary); }

/* ── 指定列表头（站点/推配送单量/配送完成单/天气等级/恶单占比）与一级表头（预估得分/达成率/违规运单）：
      背景统一 9 级主题色，文字与排序箭头改主色保证对比 ── */
.dv-table :deep(.el-table__header-wrapper tr th.el-table__cell.dv-hd-theme),
.dv-table :deep(.el-table__fixed-header-wrapper tr th.el-table__cell.dv-hd-theme),
.dv-table :deep(.el-table__header-wrapper tr th.el-table__cell.dv-col-team),
.dv-table :deep(.el-table__fixed-header-wrapper tr th.el-table__cell.dv-col-team),
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-score),
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-rate),
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-other) {
  background-color: var(--el-color-primary-light-9);
}
.dv-table :deep(th.el-table__cell.dv-hd-theme .cell),
.dv-table :deep(th.el-table__cell.dv-col-team .cell),
/* 一级表头（组头）：需带 .el-table__header-wrapper 提升特异度，压过下方通用表头的主色文字规则 */
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-score .cell),
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-rate .cell),
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-other .cell) {
  color: var(--el-color-primary);
}
/* 一级表头（组头 预估得分/达成率/违规运单）去掉下边框 */
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-score),
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-rate),
.dv-table :deep(.el-table__header-wrapper tr th.dv-grp-other) {
  border-bottom: none;
}
.dv-table :deep(th.el-table__cell.dv-hd-theme .sort-caret.ascending),
.dv-table :deep(th.el-table__cell.dv-col-team .sort-caret.ascending),
.dv-table :deep(tr th.dv-grp-score .sort-caret.ascending),
.dv-table :deep(tr th.dv-grp-rate .sort-caret.ascending),
.dv-table :deep(tr th.dv-grp-other .sort-caret.ascending) { border-bottom-color: var(--el-color-primary); }
.dv-table :deep(th.el-table__cell.dv-hd-theme .sort-caret.descending),
.dv-table :deep(th.el-table__cell.dv-col-team .sort-caret.descending),
.dv-table :deep(tr th.dv-grp-score .sort-caret.descending),
.dv-table :deep(tr th.dv-grp-rate .sort-caret.descending),
.dv-table :deep(tr th.dv-grp-other .sort-caret.descending) { border-top-color: var(--el-color-primary); }

/* 默认隐藏排序图标及占位，仅当前排序列展示 */
.dv-table :deep(.caret-wrapper) { display: none; }
.dv-table :deep(th.ascending .caret-wrapper),
.dv-table :deep(th.descending .caret-wrapper) { display: inline-flex; }

/* 表头内容居中（仅表头，不影响单元格正文对齐） */
.dv-table :deep(.el-table__header-wrapper th.el-table__cell .cell),
.dv-table :deep(.el-table__fixed-header-wrapper th.el-table__cell .cell) {
  text-align: center;
}

/* 除站点列外，其余列正文居中（含固定列体） */
.dv-table :deep(.el-table__body-wrapper .cell),
.dv-table :deep(.el-table__fixed-body-wrapper .cell) {
  text-align: center;
}
/* 站点列保持左对齐 */
.dv-table :deep(.dv-col-team .cell) {
  text-align: left;
}
/* 历史分组列（月份/日期/分层）：左侧固定，表头主题色，内容居中不换行 */
.dv-table :deep(.el-table__header-wrapper th.el-table__cell.dv-col-group),
.dv-table :deep(.el-table__fixed-header-wrapper th.el-table__cell.dv-col-group) {
  background-color: var(--el-color-primary-light-9);
}
.dv-table :deep(th.el-table__cell.dv-col-group .cell) { color: var(--el-color-primary); }
.dv-table :deep(.dv-col-group .cell) { text-align: center; }
.dv-group-cell { white-space: nowrap; font-weight: var(--fw-semibold); }
/* 新增列：长表头允许强制换行（中文按字断行） */
.dv-table :deep(.dv-col-fake .cell) {
  white-space: normal;
  word-break: break-all;
  line-height: 1.3;
}
/* 比率数值列不换行：如「物流妥投率」的 97.654% 被压行影响读数，强制单行展示 */
.dv-table :deep(.el-table__body-wrapper td.dv-nowrap .cell),
.dv-table :deep(.el-table__fixed-body-wrapper td.dv-nowrap .cell) {
  white-space: nowrap;
}

.dv-refresh-btn { min-width: 92px; }
.dv-refresh-btn.is-disabled { color: var(--el-text-color-regular); }
.dv-cd { font-size: 12px; opacity: .75; }
</style>
