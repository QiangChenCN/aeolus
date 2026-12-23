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
      <el-radio-group v-model="metricView" size="small" class="dv-metric-seg">
        <el-radio-button value="score">得分</el-radio-button>
        <el-radio-button value="rate">达成</el-radio-button>
        <el-radio-button value="order">订单</el-radio-button>
      </el-radio-group>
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
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';

import { fetchTeams, fetchAssessmentStation, fetchAssessmentRefresh, fetchRefreshCooldown, markRefreshCooldown, fetchAssessmentTeams, fetchServiceQualityTargets, fetchAssessmentAutoConfig, saveAssessmentAutoConfig } from '@shared/api/dashboards.js';
import { useAuthStore } from '@shared/stores/auth.js';
import { useRouter } from 'vue-router';
import { num, pct, cardFmt, rateSort, fmtRate, fmtMin, scoreBelowFull, weatherSeverityRank, weatherTagType, weatherRank, weatherSort, fmtRatio, adverseRatioCls, measureTextWidth, targetCls, todayYmd } from './service-quality-helpers.js';

// 入口模式：today=实时看板（默认，初始选中今天）；history=历史看板（初始选中昨天，只读）。
// 两种模式共用同一套展示/筛选/下钻逻辑，仅初始日期与标题不同；切换日期后行为一致。
const props = defineProps({
  // today=实时监控（默认选中今天，SSE/自动刷新）；history=历史只读（默认选中昨天，可按区间筛选）。
  initialMode: { type: String, default: 'today' },
  // 实时入口按既定决定不展示电联率/IM 回复率/商家拜访率三列；历史入口保留。
  showExtendedMetrics: { type: Boolean, default: true },
  // 历史看板分组粒度：month=自然月、day=逐日、layer=日期类型×天气；空=一站一行（实时入口）。
  groupBy: { type: String, default: '' },
  // 纯表格模式：只渲染表格，隐藏标题/筛选/指标切换/刷新/提示/KPI 卡片（日达成页使用）。
  tableOnly: { type: Boolean, default: false },
});

const router = useRouter();
const auth = useAuthStore();
// v-perm 只能作用于原生 DOM；ElPopover 根节点是 Fragment，指令会被 Vue 忽略并告警。
// 这里用与 v-perm 完全相同的权限口径做 v-if 门控：无权限时不创建组件，而非事后删 DOM。
const canAutoRefresh = computed(() => auth.hasPerm('data:auto-refresh'));

/* 违规运单下钻：点击实时监控某站点的违规计数，跳转到「违规处罚」看板（实时 tab）并按
   站点 + 违规分类/类型 + 成立状态 筛选逐单明细。
   映射以 services/compute/analytics/domains/assessment/violations.py 的计数口径为准：
     · 投诉/差评/索赔/物流责取消 → 违规分类 精确相等（COMPLAIN/BAD_REVIEW/CLAIM/CANCEL）
     · 提前点送达 → 违规类型 1039（提前点送达（索赔））
     · 虚假报备商户出餐慢取消 → 违规类型 1004（违规取消，含虚假报备，看板可按违规原因手筛）
     · 高比单物流责取消 → 违规分类 CANCEL（处罚看板无「高比单」字段，仅能落到取消大类）
   T8超时 / 高比单T8超时 是订单口径（非处罚明细），无对应处罚记录，改为下钻到「配送超时」看板·运单明细。 */
const DRILL = {
  complaint:                   { cat: 'COMPLAIN' },  // 投诉 → 违规分类 COMPLAIN
  bad_review:                  { cat: 'BAD_REVIEW' }, // 差评 → 违规分类 BAD_REVIEW
  claim:                       { cat: 'CLAIM' },     // 索赔 → 违规分类 CLAIM（餐货损）
  cancel_liable:               { cat: 'CANCEL' },    // 物流责取消 → 违规分类 CANCEL
  gaobi_cancel_liable:         { cat: 'CANCEL' },    // 高比单物流责取消 → 违规分类 CANCEL（无法再按高比单细分）
  early_delivered:             { type: '1039' },     // 提前点送达 → 违规类型 1039（提前点送达（索赔））
  false_report_slow_unfinished: { type: '1004' },     // 虚假报备商户出餐慢取消 → 违规类型 1004（违规取消）
};
function drillTo(row, metric) {
  const d = DRILL[metric];
  if (!d || num(row[metric]) === 0) return;
  // 历史模式下钻 → 违规处罚「月累计」页签 + 传入日期区间（看历史明细）；
  // 实时模式仍走「实时」页签（原行为）。
  const q = { site: row.team_name, status: '10' };
  if (isHistory.value) {
    q.tab = 'monthly';
    q.start = rangeStart();
    q.end = rangeEnd();
  } else {
    q.tab = 'realtime';
  }
  if (d.cat) q.cat = d.cat;
  if (d.type) q.type = d.type;
  router.push({ name: 'unsatisfied', query: q });
}
// T8超时 / 高比单T8超时：订单口径指标，下钻到「配送超时」看板的运单明细页
// （配送超时看板只存 T8 超时单明细，故 tt=gaobi 仅用于高比单子集的二次过滤）
function drillTimeout(row, metric) {
  if (num(row[metric]) === 0) return;
  const q = { tab: 'order', team: row.team_id };
  if (metric === 'gaobi_order') q.tt = 'gaobi';
  router.push({ name: 'timeout', query: q });
}


const teams = ref([]);
const teamSel = ref('__all__');
const filterOpen = ref(false);
const metricView = ref('score'); // 表格指标分组：得分 / 达成 / 订单
/* 展示站点配置：teamsCfg = 已配置展示的站点 id；未配置任何站点时回落全部（teamOptions 兜底）。 */
const teamsCfg = ref([]);
const teamsLoadError = ref('');
const teamsCfgLoadError = ref('');
const teamOptions = computed(() =>
  teams.value.filter((t) => !teamsCfg.value.length || teamsCfg.value.includes(String(t.id)))
);
function currentTeamIds() {
  return teamSel.value === '__all__'
    ? teamOptions.value.map((t) => t.id)
    : [teamSel.value];
}
function emptyTeamIdsMessage() {
  const parts = [
    `站点目录 ${teams.value.length} 个`,
    `展示配置 ${teamsCfg.value.length} 个`,
    `交集 ${teamOptions.value.length} 个`,
  ];
  if (teamsLoadError.value) parts.push(`站点目录读取失败：${teamsLoadError.value}`);
  if (teamsCfgLoadError.value) parts.push(`展示配置读取失败：${teamsCfgLoadError.value}`);
  return `站点列表为空：${parts.join('；')}。请检查 /api/teams 和 /api/assessment/teams`;
}
const rows = ref([]);          // 有数据的站点行（已过滤 need_refresh）
const loading = ref(false);
/* loading 改为「引用计数」：手动刷新（load）与等待新数据循环（waitForFresh，也可由 SSE 回读单独发起）
   是两个互相独立、可能并发的生命期，各自 beginLoad/endLoad，计数归零才熄灭动画。
   早先用单一的 refreshing 布尔量决定是否收尾，只要有一个无关的循环在跑，
   load 的 finally 就会跳过复位，把动画永远留在屏幕上。 */
let loaders = 0;
function beginLoad() { loaders += 1; loading.value = true; }
function endLoad() { loaders = Math.max(0, loaders - 1); if (loaders === 0) loading.value = false; }
const loaded = ref(false);
const attempted = ref(0);      // 本次实际请求的站点数
const lastUpdated = ref('');   // 最近一次成功取数时间（YYYY-MM-DD HH:MM:SS，北京时间）

/* —— 自动刷新：SSE 推送优先，断开时回退前端定时取数 —— */
// 初始安全默认值；页面加载时会读服务端持久化配置（fetchAssessmentAutoConfig）覆盖为「上次设置」。
const autoRefresh = ref(true);
const intervalSec = ref(600);
const intervalPopoverVisible = ref(false);
const refreshChipText = computed(() => (
  autoRefresh.value ? `自动 · ${intervalSec.value / 60} 分钟` : '手动 · 已关闭'
));
/* 一个 radio 组同时表达「关闭 / 间隔」；写回时复用 onAutoToggle 的冷却与持久化逻辑。 */
const refreshMode = computed({
  get: () => (autoRefresh.value ? String(intervalSec.value) : 'off'),
  set: (v) => {
    intervalPopoverVisible.value = false;
    if (v === 'off') {
      void onAutoToggle(false);
    } else {
      intervalSec.value = Number(v);
      void onAutoToggle(true);
    }
  },
});
const countdown = ref(0);     // 距下次取数的 ETA（SSE 在线=服务端 next_fetch_at；离线=前端回退轮询时刻）
let pollTimer = null;          // 前端回退取数定时器（仅 SSE 断开时使用）
let tickTimer = null;          // 统一读秒 tick（按绝对到期时刻重算，避免本地自减漂移）
let serverClockSkew = 0;       // 服务端时钟 - 浏览器时钟（ms），用于把服务端绝对时刻换算到浏览器时钟
let cooldownUntil = 0;         // 手动冷却到期时刻（浏览器时钟 epoch ms）
let nextFetchAt = 0;           // 下次自动取数时刻（浏览器时钟 epoch ms）

const sseConnected = ref(false);
let es = null;                 // EventSource 实例
let rbTimer = null;            // SSE「updated」防抖回读
let rbPendingAt = 0;           // 待消费的 updated 服务端时戳（取其中最新的一条）
let refreshCycleActive = false; // fetch 从发起到读盘结束：期间 SSE 回读不另起循环，时戳留给当前循环消费
let refreshing = false;        // waitForFresh 循环进行中

/** 'YYYY-MM-DD HH:MM:SS'（北京时间）→ epoch ms；无法解析返回 NaN。
    与服务端 Date.now()（真 epoch）同一时刻轴，可直接相减比较新旧。 */
function beijingMs(s) {
  if (typeof s !== 'string' || !s) return NaN;
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 8, +m[5], +m[6]);
}
/* 事件时戳在「两路落库之后、推送之前」打点，而 fetched_at 记的是落库时刻，
   两者相差一次入库事务 + 缓存失效回调的耗时（1400 条运单实测约 2~3 秒）。
   两者都是服务端时钟，容差取 15s 足以吸收这段固定偏差与 SSE 传输延迟，
   避免把「刚推来的就是最新数据」误判成陈旧而白等一轮。 */
const FRESH_TOLERANCE_MS = 15000;

/** 手动刷新已经读到该事件对应的数据时，连同未触发的防抖定时器一起清掉。
    否则定时器 600ms 后用 sinceMs=0 再拉起 waitForFresh，会把 loading 空转到 45s。 */
function clearSseReadback() {
  if (rbTimer) { clearTimeout(rbTimer); rbTimer = null; }
  rbPendingAt = 0;
}

/**
 * SSE「updated」到达：防抖后回读，并把该事件的服务端时戳带给等待循环。
 *
 * 为什么必须带时戳：手动刷新自己也会「先取数 → 再等新数据」，它在收尾时已经把
 * lastUpdated 推到了本次数据的 fetched_at。若回读仍按「等到比 lastUpdated 更新」为
 * 唯一出口，就会在手动刷新刚结束的瞬间（防抖 600ms 后 refreshing 已复位）又拉起一个
 * 永远等不到结果的循环，空转到 deadline —— 表现即「手动刷新一直卡在 loading」。
 * 有了时戳，循环一旦发现手上数据已不比该事件旧，就立即收尾。
 */
function scheduleReadback(at = 0) {
  rbPendingAt = Math.max(rbPendingAt, Number(at) || 0);
  if (rbTimer) clearTimeout(rbTimer);
  rbTimer = setTimeout(() => {
    rbTimer = null;
    // 刷新循环或取数周期进行中：时戳留在 rbPendingAt，由 waitForFresh 每轮读取并消费。
    if (refreshing || refreshCycleActive) return;
    const sinceMs = rbPendingAt;
    // 时戳已被本次刷新自己消费（见 clearSseReadback）：别再起一个没有事件可等的空循环。
    if (!sinceMs) return;
    rbPendingAt = 0;
    void waitForFresh(lastUpdated.value || null, sinceMs);
  }, 600);
}
/** 订阅实时监控 SSE（/api/assessment-fetch/stream）：取数完成 → 服务端推 updated → 前端回读并校准读秒。 */
function initSse() {
  if (es) return;
  // withCredentials: 同源（vite 5173 → proxy → 8787，cookie 按 localhost 域共享）携带会话 Cookie，
  // 否则 EventSource 默认不带凭据，会被全局 AccessGuard 拒成 401，SSE 永远连不上。
  es = new EventSource('/api/assessment-fetch/stream', { withCredentials: true });
  es.onopen = () => {
    sseConnected.value = true;
    void syncStatus(); // 连接建立即按服务端权威时钟/调度状态校准读秒
    applyPoll();
  };
  es.onerror = () => { sseConnected.value = false; applyPoll(); };
  es.onmessage = (ev) => {
    let p = {};
    try { p = JSON.parse(ev.data); } catch { /* ignore */ }
    if (p && p.type === 'updated') {
      // SSE 事件携带服务端权威的 cooldown / auto 状态：按绝对到期时刻校准两个读秒，
      // 不再从「取数完成」时刻把 ETA 重置为 intervalSec（后端实际以取数开始时刻计时）。
      applyCooldownStatus(p.cooldown || { server_time_ms: p.server_time_ms });
      if (p.auto) applyAutoStatus(p.auto);
      else { nextFetchAt = Date.now() + intervalSec.value * 1000; renderTick(); }
      scheduleReadback(p.at);
    }
  };
}

/* —— 读秒：以服务端权威时钟与绝对到期时刻为准 ——
   后端手动冷却按持久化的 last_manual_refresh_ms + 60s 计算，自动调度按
   lastFetch + intervalSec 计算。前端若用 setInterval 每秒自减，浏览器后台节流、
   请求 RTT、刷新耗时超过前端超时都会让读秒与后端脱节。这里统一保存绝对到期时刻，
   每次 tick 用 Date.now() 重算，并在关键时机向后端校准。 */
const cooldownRemaining = ref(0); // 距可再次手动刷新的剩余秒数（≥0，由 cooldownUntil 推导）

function syncServerClock(serverTimeMs) {
  if (typeof serverTimeMs !== 'number' || !Number.isFinite(serverTimeMs)) return;
  serverClockSkew = serverTimeMs - Date.now();
}
function applyCooldownStatus(s) {
  if (!s) return;
  syncServerClock(s.server_time_ms);
  let until = 0;
  if (Number.isFinite(Number(s.cooldown_until_ms)) && Number(s.cooldown_until_ms) > 0) {
    until = Number(s.cooldown_until_ms) - serverClockSkew;
  } else if (Number.isFinite(Number(s.remaining_sec)) && Number(s.remaining_sec) > 0) {
    until = Date.now() + Number(s.remaining_sec) * 1000;
  }
  // 后端刷新在途时冷却可能已归零，但仍有 retry_after_sec：保证按钮继续读秒
  if (Number.isFinite(Number(s.retry_after_sec)) && Number(s.retry_after_sec) > 0) {
    until = Math.max(until, Date.now() + Number(s.retry_after_sec) * 1000);
  }
  cooldownUntil = Math.max(0, until);
  renderTick();
}
function applyAutoStatus(ac) {
  if (!ac) return;
  syncServerClock(ac.server_time_ms);
  if (typeof ac.enabled === 'boolean') autoRefresh.value = ac.enabled;
  if (ac.intervalSec) intervalSec.value = ac.intervalSec;
  nextFetchAt = Number.isFinite(Number(ac.next_fetch_at)) && Number(ac.next_fetch_at) > 0
    ? Number(ac.next_fetch_at) - serverClockSkew
    : 0;
  renderTick();
}
function renderTick() {
  cooldownRemaining.value = cooldownUntil > 0
    ? Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000))
    : 0;
  countdown.value = nextFetchAt > 0
    ? Math.max(0, Math.ceil((nextFetchAt - Date.now()) / 1000))
    : (autoRefresh.value && sseConnected.value ? 0 : intervalSec.value);
}
function startTick() {
  stopTick();
  renderTick();
  tickTimer = setInterval(renderTick, 500);
}
function stopTick() {
  if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
}
/** 拉取后端权威状态（冷却 + 自动调度）校准两个读秒；只 GET，不回写配置。 */
async function syncStatus() {
  const [cooldown, auto] = await Promise.all([
    fetchRefreshCooldown().catch(() => null),
    fetchAssessmentAutoConfig().catch(() => null),
  ]);
  applyCooldownStatus(cooldown);
  if (auto) applyAutoStatus(auto);
}

function stopPoll() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  nextFetchAt = 0;
  renderTick();
}
/** 前端回退取数定时器（仅 SSE 断开时启用，保持旧行为）。 */
function startLegacyPoll() {
  stopPoll();
  const schedule = () => {
    // ETA 对齐下一次本地轮询的触发时刻
    nextFetchAt = Date.now() + intervalSec.value * 1000;
    renderTick();
  };
  schedule();
  pollTimer = setInterval(() => {
    schedule();
    void load(true, true, false);
  }, intervalSec.value * 1000);
}

// 把当前开关 + 间隔显式推到服务端（服务端持久化，重启不丢；单一真相源，前端不再用 localStorage）。
function pushConfig() {
  return saveAssessmentAutoConfig({
    enabled: autoRefresh.value,
    intervalSec: intervalSec.value,
  }).then((ac) => {
    // setConfig 会把 lastFetch 归零并立即触发一轮取数，用响应里的 next_fetch_at 校准读秒
    applyAutoStatus(ac);
  }).catch(() => {
    ElMessage.warning('自动刷新配置保存失败，刷新页面后可能恢复旧设置');
  });
}
/**
 * 统一调度自动刷新：
 *   · SSE 在线 → 服务端按服务端配置定时取数并推送「updated」，前端按 next_fetch_at 跑 ETA；
 *   · SSE 断开 → 回退前端定时取数（旧行为），保证仍有数据。
 * 注意：本函数只管定时器，不向服务端回写配置（避免在重连时用前端可能过期的旧值覆盖服务端持久化值）。
 */
function applyPoll() {
  stopPoll();
  // 关闭自动刷新后，无论 SSE 在线与否都不得再起定时器/取数循环（冷却读秒由常驻 tick 维持）。
  if (!autoRefresh.value) return;
  if (sseConnected.value) {
    // 权威 ETA 由 syncStatus / SSE updated 下发；未就绪前显示 0，不盲显 intervalSec
    renderTick();
  } else {
    startLegacyPoll();
  }
}
async function onAutoToggle(on) {
  autoRefresh.value = on; // 开关已移除，这里自行维护状态（原先由 el-switch 的 v-model 更新）
  if (!on) {
    // 从自动切回手动：默认进入 1 分钟冷却，避免刚切回就手动重算；后端落盘保证刷新页面也不失效
    try {
      const s = await markRefreshCooldown();
      applyCooldownStatus(s && s.remaining_sec != null ? s : { remaining_sec: 60 });
    } catch (e) {
      applyCooldownStatus({ remaining_sec: 60 });
    }
  }
  await pushConfig(); // 等 POST 返回后端最新调度状态再起定时器，避免 GET/POST 竞态覆盖
  applyPoll();
}

// 是否「全站无落盘数据」：由 station 响应顶层 data_status==='no_data' 判定，
// 而非 rows 是否为空——否则会把「所选站点当天真实 0 单」误判成「没落盘」而错弹提示。
const noData = ref(false);
const noDataNote = ref('');
// 读取/计算出错态：与「未落盘(no_data)」区分，避免把「计算报错」误显示成「没数据」。
const hasError = ref(false);
const errorMsg = ref('');
const needRefresh = computed(() => loaded.value && attempted.value > 0 && noData.value);
const dataNote = computed(() => {
  const p = rows.value.find((x) => x.data_status === 'partial');
  return p ? p.data_note || '' : '';
});
/* 本次刷新「部分失败」提示（两路取数只要一路失败就置位，成功或未取数时清空）。
   运单那路失败 → 订单类指标整行不可用（站点行不展示），违规指标是上一次成功数据；
   违规那路失败 → 违规类指标显示「—」，订单类指标是上一次成功数据。
   两者都失败 → 看板基本无可展示数据。提示必须常驻，不能只弹一次性 toast
   （自动轮询时用户根本看不到 toast，会以为看板就是当前数据）。 */
const refreshNote = ref('');

/* 聚合比率：全精度计算，不做任何四舍五入。
   展示精度统一由 fmtRate 决定（T8准时率最多 2 位小数，不满意率/物流妥投率最多 3 位），
   后端落库与排序也始终用全精度 —— 这里若预 round 到 1 位，卡片就会少显示一位
   （如 97.65% 被压成 97.6%），与「最多 N 位」的口径不符。 */

const agg = computed(() => {
  const r = rows.value;
  const pushed = r.reduce((a, x) => a + num(x.pushed_order_volume), 0);
  const completed = r.reduce((a, x) => a + num(x.delivery_completed), 0);
  const t8 = r.reduce((a, x) => a + num(x.t8_timeout), 0);
  const complaint = r.reduce((a, x) => a + num(x.complaint), 0);
  const bad = r.reduce((a, x) => a + num(x.bad_review), 0);
  const claim = r.reduce((a, x) => a + num(x.claim), 0);
  const cancel = r.reduce((a, x) => a + num(x.cancel_liable), 0);
  const early = r.reduce((a, x) => a + num(x.early_delivered), 0);
  return {
    pushed, completed, t8, complaint, bad, claim, cancel, early,
    ontime: pct(completed - t8, completed),
    unsat: pct(complaint * 5 + bad * 5 + claim, pushed),
    fulfill: pct(completed, completed + cancel + early * 2),
  };
});

/* KPI 卡片数据（供 el-statistic 渲染）。
   el-statistic 的 value 只接受 Number，故无数据时传 0、由 formatter 输出「—」（none 标记）。 */
const cards = computed(() => {
  const zeroCls = (v) => (v != null && Number(v) === 0 ? 'is-zero' : '');
  const mk = (label, raw, digits, cls, delta = '') => ({
    label,
    value: raw == null ? 0 : raw,
    none: raw == null,
    digits,
    suffix: digits > 0 ? '%' : '',
    cls: cls || '',
    delta,
    deltaCls: '',
  });
  return [
    mk('推配送单量', agg.value.pushed, 0),
    mk('配送完成单', agg.value.completed, 0),
    mk('T8超时单', agg.value.t8, 0),
    mk('投诉', agg.value.complaint, 0, zeroCls(agg.value.complaint)),
    mk('差评', agg.value.bad, 0, zeroCls(agg.value.bad)),
    mk('索赔', agg.value.claim, 0, zeroCls(agg.value.claim)),
    mk('物流责取消', agg.value.cancel, 0, zeroCls(agg.value.cancel)),
    mk('提前点送达', agg.value.early, 0, zeroCls(agg.value.early)),
  ];
});

/* 分组列的字段名与表头：分组行由后端在每行回出 group_key / group_label。 */
const groupColumnLabel = computed(() => ({ month: '月份', day: '日期', layer: '分层' }[props.groupBy] || '分组'));
const groupColumnProp = computed(() => (props.groupBy === 'day' ? 'stat_date' : 'group_key'));

/* 日达成表格的日期分层文案（后端 date_type：weekday=周中 / weekend=周末）。 */
function dateTypeText(row) {
  if (!row || !row.date_type) return '—';
  return row.date_type === 'weekend' ? '周末' : '周中';
}

const teamNameMinWidth = computed(() => {
  let max = 0;
  for (const r of (rows.value || [])) {
    const w = measureTextWidth(String(r.team_name || ''));
    if (w > max) max = w;
  }
  return Math.max(120, Math.ceil(max) + 28);
});
/* ── 分层目标（考核设置：日期类型 × 天气）前端取数 ───────────────────────────
   表格列用后端随行返回的命中目标线(row.*_tiers)；顶部卡片是全站/多站聚合值，
   后端不按聚合算目标，故前端持有一份目标配置自行取格比较。
   天气键以后端随行返回的 row.weather_key 为准（与 board.py weather_key 一致）。 */
const sqTargets = ref(null);      // targets[metric][date_type][weather] = {tierKey: 阈值}
const sqDateOverrides = ref({});  // 特殊日期覆盖表 { 'YYYY-MM-DD': 'weekday'|'weekend' }
const sqTierScores = ref({});     // 档位→得分映射（按考核项 {metric: {tierKey: score}}；__all__ 为旧共享形态回落）
/* 旧缓存行无 weather_key 时的固定标签映射回落（默认四级） */
const WEATHER_KEY_MAP = { 正常天: 'normal', 轻微恶天: 'light', 一般恶天: 'moderate', 严重恶天: 'severe' };
/* 日型：周六/周日 → weekend，其余 weekday；再套特殊日期覆盖表（与后端 resolve_date_type 一致） */
function resolveDateType(dateStr) {
  const ov = sqDateOverrides.value[dateStr];
  if (ov === 'weekday' || ov === 'weekend') return ov;
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.getUTCDay() >= 6 ? 'weekend' : 'weekday';
}
/* 取某指标在 (日型, 天气) 下的三档阈值；缺维度回落代表格（与后端 metric_tiers 一致） */
function metricTiers(metric, dateType, weather) {
  const m = sqTargets.value && sqTargets.value[metric];
  if (!m) return null;
  const dt = m[dateType] || m.weekday;
  if (!dt) return null;
  return dt[weather] || dt.normal || null;
}
/* 聚合卡片所用天气档位：所展示站点中的最严档位。
   聚合值混合了各站订单，只要有站点处于更差天气，就按更宽松的目标评，
   避免把恶天订单按正常天目标过严评判（各站同城同日，通常档位一致）。 */
function worstWeatherKey() {
  let w = 'normal';
  let wr = weatherSeverityRank(w);
  for (const r of rows.value) {
    const k = r.weather_key || WEATHER_KEY_MAP[String(r.weather_level || '')];
    const kr = weatherSeverityRank(k);
    if (k && kr > wr) { w = k; wr = kr; }
  }
  return w;
}

/* 昨天（北京时间 T-1）：看板默认展示昨日已完结的考核（较今日实时更稳定）。 */
function yesterYmd() {
  return new Date(Date.now() + 8 * 3600 * 1000 - 24 * 3600 * 1000).toISOString().slice(0, 10);
}

/* ── 日期选择（实时 / 历史）────────────────────────────────────────────
   dateRange = [start, end]（YYYY-MM-DD，el-date-picker value-format 直出字符串）。
   默认 [今天, 今天] = 实时模式（SSE / 自动刷新可用）；
   选历史区间或过去单日 = 历史模式（只读：禁用刷新与轮询，标注「历史数据」）。 */
const dateRange = ref(props.initialMode === 'history' ? [yesterYmd(), yesterYmd()] : [todayYmd(), todayYmd()]);
function rangeStart() {
  const v = dateRange.value && dateRange.value[0];
  return v || todayYmd();
}
function rangeEnd() {
  const v = dateRange.value && dateRange.value[1];
  return v || todayYmd();
}
/* 实时模式：选中区间末日==今天且为单日；其余（历史区间 / 过去单日）为历史模式。 */
const isHistory = computed(() => !(rangeStart() === rangeEnd() && rangeEnd() === todayYmd()));
// 历史模式的按钮只是只读提示，不要求 data:refresh；实时刷新才受该权限码约束。
const refreshPerm = computed(() => (isHistory.value ? 'view' : 'data:refresh'));
const rangeLabel = computed(() => (rangeStart() === rangeEnd() ? rangeStart() : `${rangeStart()} ~ ${rangeEnd()}`));

/* 筛选按钮摘要：不展开也能看到当前站点/日期；非默认值时按钮高亮。 */
const hasActiveFilter = computed(() => teamSel.value !== '__all__' || isHistory.value);
const filterSummary = computed(() => {
  const site = teamSel.value === '__all__'
    ? '全部站点'
    : (teamOptions.value.find((t) => String(t.id) === String(teamSel.value))?.name || '站点');
  return `${site} · ${isHistory.value ? rangeLabel.value : '今天'}`;
});
function resetFilter() {
  const def = props.initialMode === 'history' ? [yesterYmd(), yesterYmd()] : [todayYmd(), todayYmd()];
  const cur = dateRange.value || [];
  const dateChanged = cur[0] !== def[0] || cur[1] !== def[1];
  const teamChanged = teamSel.value !== '__all__';
  teamSel.value = '__all__';
  if (dateChanged) {
    dateRange.value = def; // 由 watch(dateRange) 统一重载，避免重复请求
  } else if (teamChanged) {
    void load(false, false, false);
  }
}

/* 把北京时间 YYYY-MM-DD 转成浏览器本地 Date，保证 value-format 得到的仍是该 YYYY-MM-DD；
   不能直接用 new Date()（本地“今天”在非东八区会与 todayYmd() 差一天）。 */
function ymdDate(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(y, m - 1, d);
}
/* 日期选择器快捷项（Element Plus shortcuts 的 value 返回 Date/Date[]，经 value-format 归一为字符串）。 */
const dateShortcuts = [
  { text: '今天', value: () => { const t = ymdDate(todayYmd()); return [t, t]; } },
  { text: '近 7 天', value: () => { const e = ymdDate(todayYmd()); const s = ymdDate(todayYmd()); s.setDate(s.getDate() - 6); return [s, e]; } },
  { text: '近 30 天', value: () => { const e = ymdDate(todayYmd()); const s = ymdDate(todayYmd()); s.setDate(s.getDate() - 29); return [s, e]; } },
];
/* 不允许选未来日期（考核数据只可能落在北京时间今天及以前）。 */
function disableFutureDate(time) {
  const y = time.getFullYear();
  const m = String(time.getMonth() + 1).padStart(2, '0');
  const d = String(time.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}` > todayYmd();
}

/* 分层目标配置按所选区间「末日所在月份」取（历史模式下用历史月份的目标线）。 */
async function loadSqTargets(month) {
  try {
    const sq = await fetchServiceQualityTargets(month);
    if (sq && sq.ok) {
      sqTargets.value = sq.targets || null;
      sqDateOverrides.value = sq.date_overrides || {};
      // 档位→得分映射（按考核项 {metric: {tierKey: score}}）；后端缺省回落默认三档。
      // 兼容旧形态：数组（历史全员共用一份）→ 存到 __all__ 供所有指标回落。
      const tIn = sq.tiers || {};
      const toMap = (list) => Object.fromEntries((list || []).map((t) => [t.key, Number(t.score)]));
      if (Array.isArray(tIn)) {
        sqTierScores.value = { __all__: toMap(tIn) };
      } else if (tIn && typeof tIn === 'object') {
        sqTierScores.value = Object.fromEntries(
          Object.entries(tIn).map(([m, list]) => [m, toMap(list)]),
        );
      }
    }
  } catch (e) { /* ignore：目标配置不可用时卡片不着色 */ }
}

/* 历史区间「无明细数据」提示（区别于实时的未落盘 no_data）。 */
const periodNote = ref('');

/** 休眠 ms 毫秒（手动刷新轮询等待用）。 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 把 /api/assessment/station 响应应用到表格状态：过滤展示行、无数据提示、更新时间。
 * 抽出来供「手动刷新轮询」与「普通读盘」共用，避免两处重复同一套过滤/错误判定逻辑。
 */
function applyStationRows(resp, history) {
  let isNoData = false;
  let noDataNoteText = '';
  const good = [];
  if (resp && resp.ok && Array.isArray(resp.rows)) {
    // 顶层 data_status==='no_data' 判定「全站未落盘」，避免把「当天真实 0 单」误判为「没数据」。
    if (resp.data_status === 'no_data') {
      isNoData = true;
      if (resp.data_note) noDataNoteText = resp.data_note;
    }
    // 历史区间无明细（尚未落库）：只读提示，不触发取数。
    if (history && resp.data_status === 'empty' && resp.data_note) {
      periodNote.value = resp.data_note;
    }
    for (const row of resp.rows) {
      if (!row) continue;
      // 推配送单量为 0 的站点前端不展示（后端仍照常计算）；其余站点正常展示
      if (num(row.pushed_order_volume) === 0) continue;
      good.push(row);
    }
  } else if (resp && resp.ok === false) {
    // 计算层返回 200 但 ok:false（计算报错）：显式错误态，区别于「未落盘」。
    hasError.value = true;
    errorMsg.value = (resp.error && (resp.error.message || resp.error)) || '考核数据计算出错，请稍后重试';
  }
  rows.value = good;
  noData.value = isNoData;
  noDataNote.value = noDataNoteText;
  // 注意：不再于此处更新「更新时间」。lastUpdated 只在「确认真实新数据已就绪」时
  // （load 单次读盘 / waitForFresh 收尾）才更新，避免刷新期间时间先行变动而数字未变。
}

/**
 * 「等待新数据就绪」循环：轮询 /api/assessment/station，满足任一出口即收尾。
 *
 * 两个出口缺一不可：
 *  1) 读到比 beforeFa 更新的 fetched_at（手动刷新场景：取数前记下的旧时间戳）；
 *  2) 读到的数据已不比触发本循环的 SSE 事件（sinceMs）旧 —— 说明推来的这批数据
 *     已经在手上，再等「比它更新」只会空转到 deadline。
 *     缺了出口 2，手动刷新刚把 lastUpdated 推新，600ms 后 SSE 回读又会拉起一个
 *     永远等不到结果的循环，把 loading 一直挂在屏幕上（本次修复的核心问题）。
 *
 * 之所以首次命中即可收尾：后端在「两路（违规+运单）均落盘 + 缓存失效」后才发 updated
 * （自动刷新 refreshAll 是 Promise.all 后单次 emit；手动刷新 load 也 await 两路完成才进循环），
 * 故此时数据已是两路齐全的完整结果，无需再等「连续稳定」。
 * 期间 loading 由引用计数维持为真、lastUpdated 不变——绝不在真实数据就绪前收起动画或让时间先行变动。
 */
function waitForFresh(beforeFa, sinceMs = 0, didRefresh = false) {
  const ids = currentTeamIds();
  if (!ids.length) {
    hasError.value = true;
    errorMsg.value = emptyTeamIdsMessage();
    loaded.value = true;
    return Promise.resolve();
  }
  refreshing = true;
  beginLoad();
  const start = rangeStart();
  const end = rangeEnd();
  const beforeMs = beijingMs(beforeFa);
  let finalResp = null;
  let freshest = null;
  const deadline = Date.now() + 45000;
  const run = async () => {
    while (Date.now() < deadline) {
      const r = await fetchAssessmentStation({ teams: ids, start, end, groupBy: props.groupBy }).catch(() => null);
      finalResp = r;
      if (r && r.ok) applyStationRows(r, false); // 渐进展示，但不在此更新更新时间
      const faMs = beijingMs(r && r.fetched_at);
      // 每轮都取「调用方传入 + 期间新增」的最新事件时戳，避免刷新中到达的 SSE 被丢掉。
      const eventMs = Math.max(sinceMs, rbPendingAt);
      const targetMs = eventMs > 0 ? eventMs - FRESH_TOLERANCE_MS : 0;
      // 出口 2：数据已追上触发本循环的取数事件 → 本次推来的数据已在手上。
      const caughtUp = targetMs > 0 && faMs >= targetMs;
      // 出口 1：读到比刷新前更新的数据（无法解析时间戳时退化为「有值即可」）。
      const newer = Number.isFinite(faMs) && !(Number.isFinite(beforeMs) && faMs <= beforeMs);
      if (caughtUp || newer) {
        freshest = r.fetched_at;
        if (rbPendingAt <= eventMs) clearSseReadback(); // 连防抖定时器一起清，避免随后空转
        break; // 立即收尾（数据与动画/时间同步）
      }
      if (Date.now() < deadline) await sleep(3000);
    }
    // 仅在确认真实新数据（比刷新前新 / 已追上本次事件）时更新「更新时间」，杜绝时间先行变动。
    if (freshest) lastUpdated.value = freshest;
    // 全程没拿到过一次有效响应（网络/超时/5xx）：给常驻提示，而不是静默熄灭动画了事。
    if (!finalResp && !refreshNote.value) {
      refreshNote.value = '等待考核数据更新超时，请稍后重试或联系管理员排查计算服务';
    } else if (didRefresh && !freshest && !refreshNote.value) {
      // 前端取数成功（至少一路 ok）却 45s 内 fetched_at 始终没推进：说明落库 / 缓存失效 /
      // 重算没有真正生效（区别于「数据本就没变」—— 成功写库必刷新 created_at，fetched_at 必推进）。
      // 之前这里会静默收尾，表现即「点刷新不更新、也不报错」。
      refreshNote.value = '已发起刷新，但考核计算结果 45s 内未更新：可能落库 / 缓存失效 / 计算服务异常，请检查服务器';
    }
  };
  return run().finally(() => {
    refreshing = false;
    loaded.value = true;
    endLoad();
  });
}

async function load(silent = false, fetch = false, manual = false) {
  beginLoad();
  // 每次加载先清掉上一次的「未落盘 / 出错」态，避免旧提示残留。
  hasError.value = false;
  errorMsg.value = '';
  noData.value = false;
  periodNote.value = '';
  refreshNote.value = ''; // 上次刷新失败提示不得残留到换站点/换日期后的只读加载
  const history = isHistory.value;
  const start = rangeStart();
  const end = rangeEnd();
  const ids = currentTeamIds();
  attempted.value = ids.length;
  if (!ids.length) {
    hasError.value = true;
    errorMsg.value = emptyTeamIdsMessage();
    rows.value = [];
    if (!silent) ElMessage.error(errorMsg.value);
    loaded.value = true;
    endLoad();
    return;
  }
  let didRefresh = false;
  try {
    // 取数触发条件（fetch）：手动刷新（manual=true）与自动轮询都要「取数 + 计算」；
    // 仅页面加载（fetch=false）只读已落盘数据并重新计算，不触发取数。
    // 历史模式为只读：绝不触发取数（fetch 被忽略），只按区间读历史库重算。
    if (fetch && !history) {
      refreshCycleActive = true; // SSE 事件先攒着，交给本次刷新的 waitForFresh 消费
      // 统一刷新端点：一次请求完成违规 + 运单两路；后端单次冷却占用、单次缓存失效/SSE 广播，
      // 根治「违规被冷却拦下但运单已刷新」的半刷新状态。manual=false 的自动轮询不受冷却限制。
      const combined = await fetchAssessmentRefresh({ teams: ids, date: todayYmd(), manual }).catch((e) => {
        if (!silent) ElMessage.warning('考核数据刷新失败：' + (e?.message || e));
        // 请求超时/网络失败时后端可能仍在取数并随后写冷却：立即校准一次，
        // 后端完成后 SSE updated 还会带最新 cooldown 再校准，读秒始终跟随后端。
        void fetchRefreshCooldown().then(applyCooldownStatus).catch(() => {});
        return null;
      });
      const cooldownPart = combined && combined.cooldown
        ? { ok: false, cooldown: true, remaining_sec: combined.remaining_sec, error: combined.error }
        : null;
      const violationRes = cooldownPart || (combined && combined.violation) || null;
      const deliveryRes = cooldownPart || (combined && combined.delivery) || null;
      // 任一路失败都要常驻提示：否则成功那一路的新数据会和失败那一路的旧数据/空数据
      // 混在一起展示，用户无从判断哪些数字是本次的、哪些是历史的。
      // 冷却中（cooldown）不算失败 —— 那一路本次压根没发起取数，盘上数据就是最新有效数据。
      // 请求本身抛错（超时/网络/5xx）时 catch 已把该路置为 null，同样算失败：
      // 否则那一路的失败会被静默吞掉，看板一路刷新不出数却没有任何常驻提示。
      const failed = (res) =>
        res == null || (res.cooldown !== true && res.ok !== true);
      const vFail = failed(violationRes);
      const dFail = failed(deliveryRes);
      const vErr = (violationRes && violationRes.error) || '';
      const dErr = (deliveryRes && deliveryRes.error) || '';
      if (vFail && dFail) {
        refreshNote.value = `本次刷新两路取数都失败（违规${vErr ? '：' + vErr : ''}；运单${dErr ? '：' + dErr : ''}），看板无可展示数据，请稍后重试`;
      } else if (vFail) {
        refreshNote.value = `违规处罚明细本次拉取失败${vErr ? '：' + vErr : ''}，投诉/差评/索赔等违规指标显示「—」，订单类指标仍为上一次成功拉取的数据`;
      } else if (dFail) {
        refreshNote.value = `运单明细本次拉取失败${dErr ? '：' + dErr : ''}，订单类指标暂不展示（站点行不显示），违规类指标仍为上一次成功拉取的数据`;
      } else {
        refreshNote.value = '';
      }
      // 冷却权威状态由服务端放在统一刷新响应的【顶层】（manual=true 必定下发）：
      // status 含 cooldown_until_ms / server_time_ms，冷却拒绝时还有 retry_after_sec。
      // 以服务端绝对到期时刻为准，本次刷新成功即可立刻进入读秒，且不与后端漂移。
      const cdStatus = combined && (combined.status || (combined.cooldown ? combined : null));
      if (cdStatus) applyCooldownStatus(cdStatus);
      else if (combined && combined.retry_after_sec != null) applyCooldownStatus(combined);
      didRefresh = (violationRes && violationRes.ok) || (deliveryRes && deliveryRes.ok);
    }
    // 刷新端点返回时：两路已落盘 + 缓存已失效 + SSE 已发，单次读盘就是完整新数据。
    // 不再走 waitForFresh 的 45s 循环 —— 它自己清掉时戳后，600ms 的 SSE 防抖定时器
    // 仍会用 sinceMs=0 再起一个空循环，表现即「数据闪一下又转 10 多秒」。
    // refreshCycleActive 在本函数 finally 前一直为真，期间到达的 SSE 只会攒着，随后统一清掉。
    const resp = await fetchAssessmentStation({ teams: ids, start, end, groupBy: props.groupBy }).catch((e) => {
      // 请求层异常（网络/超时/5xx）：显式进入错误态，不再静默吞成「空表」或误判「未落盘」。
      hasError.value = true;
      errorMsg.value = (e && e.message) || '读取考核数据失败（网络或超时），请稍后重试';
      return null;
    });
    if (resp) applyStationRows(resp, history);
    if (!history && resp && resp.ok && resp.fetched_at) lastUpdated.value = resp.fetched_at;
    // 本次刷新已回读到新数据：连同未触发的 SSE 防抖定时器一起清掉，杜绝二次转圈。
    if (manual && fetch && !history && didRefresh) clearSseReadback();
  } catch (e) {
    if (!silent) ElMessage.error(e.message || '加载失败');
    if (!silent) rows.value = [];
  } finally {
    // 动画按引用计数收尾：本函数自己 beginLoad 的那一份必定在这里归还，
    // 与「是否有别的等待循环在跑」无关 —— 早先依赖 refreshing 判定，
    // 一个无关的 SSE 回读循环就能让本次加载的动画永不熄灭。
    loaded.value = true;
    refreshCycleActive = false;
    endLoad();
    // 不在 load 结束时重置 countdown：ETA 由服务端 next_fetch_at（或前端回退轮询时刻）驱动，
    // 任何本地读盘/刷新都不改变后端调度时钟。
  }
}

/** 页面从后台回到前台时按后端权威时钟校准读秒（后台标签页定时器会被浏览器节流）。 */
function onVisibilityChange() {
  if (document.visibilityState === 'visible' && !isHistory.value) void syncStatus();
}

onMounted(async () => {
  startTick(); // 常驻读秒 tick：按绝对到期时刻重算冷却与 ETA
  // 四项初始化互不依赖：并行拉取，避免串行 await 拖慢首屏。
  await Promise.all([
    fetchTeams().then((t) => { teams.value = (t && t.teams) || []; teamsLoadError.value = ''; })
      .catch((e) => { teamsLoadError.value = (e && e.message) || '站点目录接口失败'; }),
    fetchAssessmentTeams().then((tc) => { teamsCfg.value = (tc && tc.teams) || []; teamsCfgLoadError.value = ''; })
      .catch((e) => { teamsCfgLoadError.value = (e && e.message) || '展示配置接口失败'; }),
    loadSqTargets(rangeEnd().slice(0, 7)),
    syncStatus(),
  ]);
  // 页面加载即读盘展示：fetch=false 只读盘重算，不触发取数；未落盘时由信息栏引导刷新或自动取数兜底。
  await load(false, false, false);
  if (!isHistory.value) { initSse(); applyPoll(); }
  document.addEventListener('visibilitychange', onVisibilityChange);
});

/* 日期切换：按新区间末日所在月份重取目标线；历史模式停掉实时轮询/SSE，实时模式恢复；随后重载。 */
watch(dateRange, () => {
  void loadSqTargets(rangeEnd().slice(0, 7));
  intervalPopoverVisible.value = false; // 历史模式下该入口被卸载，回来时不要自动弹开
  if (isHistory.value) {
    stopPoll();
    if (es) { es.close(); es = null; }
    sseConnected.value = false;
  } else {
    if (!es) initSse();
    applyPoll();
    void syncStatus();
  }
  load(false, false, false);
});

/* 历史 tab 切换：只改分组粒度，不重置站点/日期筛选，重新只读取数。 */
watch(() => props.groupBy, () => { void load(false, false, false); });

onUnmounted(() => {
  if (es) { es.close(); es = null; }
  if (rbTimer) { clearTimeout(rbTimer); rbTimer = null; }
  document.removeEventListener('visibilitychange', onVisibilityChange);
  stopPoll();
  stopTick();
});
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
