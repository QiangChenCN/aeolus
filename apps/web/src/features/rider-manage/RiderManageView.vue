<template>
  <el-config-provider size="small">
  <div class="rm">
    <div class="rm-bar">
      <h1 class="v-title">骑手管理</h1>
      <div class="rm-actions">
        <el-button size="small" @click="openColumnSetting">
          <el-icon><Setting /></el-icon> 列设置
        </el-button>
        <el-button
          v-if="canWrite" :loading="importing"
          type="default" size="small" @click="openImport"
        >
          <el-icon><UploadFilled /></el-icon> 批量导入
        </el-button>
        <el-button
          v-if="canWrite" class="rm-add"
          type="primary" size="small" @click="openCreate"
        >
          <el-icon><Plus /></el-icon> 新增骑手
        </el-button>
        <input ref="importInput" type="file" accept=".csv,text/csv" hidden @change="onImportFile" />
      </div>
    </div>

    <section class="rm-list">
      <div class="rm-filter-row">
        <div class="rm-filter-left">
          <el-input
            v-model="keyword" class="rm-search" size="small" placeholder="搜索姓名 / 骑手ID / 手机号" clearable
            :prefix-icon="Search" @input="onKeywordInput" @clear="reload"
          />
          <el-select v-model="teamSel" class="rm-sel" size="small" placeholder="站点" clearable filterable @change="reload">
            <el-option label="全部站点" value="" />
            <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
          </el-select>
        </div>
        <el-radio-group v-model="workStatus" @change="reload">
          <el-radio-button value="">全部</el-radio-button>
          <el-radio-button value="1">在职</el-radio-button>
          <el-radio-button value="applied">申请离职</el-radio-button>
          <el-radio-button value="2">离职</el-radio-button>
        </el-radio-group>
      </div>


        <el-alert v-if="error" type="error" :closable="false" show-icon class="rm-hint">{{ error }}</el-alert>

        <div class="rm-table-card">
          <el-table
            v-loading="loading" :data="rows" size="small" class="rm-table" height="100%"
            :empty-text="emptyText" :row-class-name="rowClass" @row-click="selectRow"
          >
            <el-table-column
              v-for="c in columns" :key="c.key" :prop="c.key" :label="c.label"
              :min-width="colWidth(c.key)" align="center" show-overflow-tooltip
            >
              <template #default="{ row }">
                <template v-if="c.key === 'workStatus'">
                  <span class="rm-state" :class="'rm-state--' + riderState(row)">
                    <i class="rm-state-dot" />{{ stateLabel(riderState(row)) }}
                  </span>
                </template>
                <template v-else-if="c.key === 'settlementPrice'">
                  <span>{{ priceCell(row) }}</span>
                  <el-button
                    v-if="priceMasked(row)" link type="primary" size="small"
                    :loading="priceLoading[row.knightId]" @click.stop="revealPrice(row)"
                  >查看</el-button>
                </template>
                <template v-else>{{ displayCell(row, c.key) }}</template>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="120" fixed="right" align="center">
              <template #default="{ row }">
                <el-tooltip content="查看骑手资料与入离职记录，可在其中编辑、调站、办理离职或复职" placement="top">
                  <el-button link type="primary" size="small" @click.stop="openHistory(row)">档案与履历</el-button>
                </el-tooltip>
              </template>
            </el-table-column>
          </el-table>
          <div class="rm-pager">
            <el-pagination
              v-model:current-page="page"
              v-model:page-size="pageSize"
              :page-sizes="[50, 100, 200, 500]"
              :total="total"
              size="small"
              layout="total, sizes, prev, pager, next, jumper"
              background
              @current-change="load"
              @size-change="() => { page = 1; load(); }"
            />
          </div>
        </div>
    </section>

    <el-dialog
      v-model="formVisible" class="rm-form-dialog"
      :title="isRehire ? '复职登记' : (isEdit ? '编辑骑手' : '新增骑手')"
      top="5vh" destroy-on-close :close-on-click-modal="false"
      :close-on-press-escape="!saving" :show-close="!saving" :before-close="onFormBeforeClose"
    >
      <div class="rm-form-intro">
        <div class="rm-form-intro-title">{{ formIntro.title }}</div>
        <div class="rm-form-intro-desc">{{ formIntro.desc }}</div>
      </div>
      <el-alert
        v-if="submitError" class="rm-form-alert" type="error" :closable="false" show-icon
        :title="submitError"
      />
      <el-form
        ref="formRef" :model="form" :rules="formRules"
        label-width="96px" class="rm-form-grouped rm-form-responsive"
        @submit.prevent="submitForm"
      >
        <el-divider content-position="left" class="rm-group-title">基本信息</el-divider>
        <div class="rm-form-grid">
          <el-form-item label="骑手ID" prop="knightId">
            <el-input v-model="form.knightId" placeholder="风神 knightId" :readonly="isEdit || isRehire" />
          </el-form-item>
          <el-form-item label="骑手姓名" prop="staffName">
            <el-input v-model="form.staffName" placeholder="骑手姓名" maxlength="30" />
          </el-form-item>
          <el-form-item label="手机号">
            <el-input v-model="form.mobile" placeholder="选填，手机号" maxlength="20" />
          </el-form-item>
          <el-form-item label="骑手属性">
            <el-select v-model="form.riderAttribute" placeholder="请选择" clearable style="width: 100%" @change="onRiderAttributeChange">
              <el-option v-for="v in RIDER_ATTRIBUTES" :key="v" :label="v" :value="v" />
            </el-select>
          </el-form-item>
          <el-form-item label="入职来源">
            <el-select v-model="form.entrySource" placeholder="请选择" clearable style="width: 100%">
              <el-option v-for="v in ENTRY_SOURCES" :key="v" :label="v" :value="v" />
            </el-select>
          </el-form-item>
          <el-form-item label="来源详情">
            <el-input v-model="form.sourceDetail" placeholder="选填" />
          </el-form-item>
        </div>

        <el-divider content-position="left" class="rm-group-title">站点</el-divider>
        <div class="rm-form-grid">
          <el-form-item label="站点" class="rm-span-2">
            <el-select v-model="form.departmentId" placeholder="选择站点" clearable filterable style="width: 100%" @change="onDepartmentChange">
              <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
            </el-select>
            <div v-if="teamSel" class="form-tip">已按当前筛选站点预填，可修改</div>
          </el-form-item>
        </div>

        <el-divider content-position="left" class="rm-group-title">结算</el-divider>
        <div v-if="form.riderAttribute !== '兼职'" class="form-tip rm-group-empty">选择「兼职」后可填写结算信息，其它属性无需填写。</div>
        <div v-else class="rm-form-grid">
          <el-form-item label="结算方式">
            <el-select v-model="form.settlementMethod" placeholder="请选择" clearable style="width: 100%" @change="onSettlementMethodChange">
              <el-option v-for="v in SETTLEMENT_METHODS" :key="v" :label="v" :value="v" />
            </el-select>
            <el-input
              v-if="form.settlementMethod === '其他'" v-model="form.settlementOther"
              class="form-gap" placeholder="请输入结算方式"
            />
          </el-form-item>
          <el-form-item v-if="form.settlementMethod" label="结算单价">
            <el-input v-model="form.settlementPrice" placeholder="选填" />
          </el-form-item>
        </div>

        <el-divider content-position="left" class="rm-group-title">证件与日期</el-divider>
        <div class="rm-form-grid">
          <el-form-item label="证件类型">
            <el-select v-model="form.idType" placeholder="请选择" style="width: 100%">
              <el-option v-for="v in ID_TYPES" :key="v" :label="v" :value="v" />
            </el-select>
          </el-form-item>
          <el-form-item label="证件号">
            <el-input v-model="form.idNumber" placeholder="选填" />
          </el-form-item>
          <el-form-item label="入职日期">
            <el-date-picker v-model="form.entryDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
            <div v-if="isRehire" class="form-tip">复职按该日期生成事件，原离职记录保留</div>
          </el-form-item>
          <el-form-item v-if="isEdit && form.preLeaveDate" label="预离职日期">
            <el-date-picker v-model="form.preLeaveDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
          </el-form-item>
          <el-form-item label="备注" class="rm-span-2">
            <el-input v-model="form.remark" type="textarea" :rows="2" placeholder="选填" />
          </el-form-item>
        </div>
      </el-form>
      <template #footer>
        <div class="rm-form-footer">
          <div class="rm-form-status" :class="{ 'is-error': !!submitError, 'is-success': !!submitSuccess }">
            <template v-if="saving"><el-icon class="is-loading"><Loading /></el-icon> 正在提交…</template>
            <template v-else-if="submitError"><el-icon><WarningFilled /></el-icon> 提交失败，请修改后重试</template>
            <template v-else-if="submitSuccess"><el-icon><CircleCheck /></el-icon> {{ submitSuccess }}</template>
            <template v-else>保存后自动刷新骑手列表</template>
          </div>
          <div class="rm-form-actions">
            <el-button :disabled="saving || !!submitSuccess" @click="requestCloseForm">取消</el-button>
            <el-button type="primary" :loading="saving" :disabled="saving || !!submitSuccess" @click="submitForm">
              {{ isRehire ? '确认复职' : (isEdit ? '保存' : '新增') }}
            </el-button>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog v-model="leaveVisible" title="办理离职" width="560px" top="5vh" destroy-on-close :close-on-click-modal="false">
      <el-form :model="leaveForm" label-width="110px">
        <el-form-item label="骑手姓名">
          <el-input v-model="leaveForm.staffName" disabled />
        </el-form-item>
        <el-form-item label="骑手ID">
          <el-input v-model="leaveForm.knightId" disabled />
        </el-form-item>
        <el-form-item label="站点名称">
          <el-input v-model="leaveForm.departmentName" disabled />
        </el-form-item>
        <el-form-item label="申请日期">
          <el-date-picker v-model="leaveForm.applyDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="预离职日期">
          <el-date-picker v-model="leaveForm.preLeaveDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="实际离职日期">
          <el-date-picker v-model="leaveForm.leaveDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
          <div class="form-tip">不填实际离职日期时骑手仍保留在在职列表，申请日期/预离职日期照常记录</div>
        </el-form-item>
        <el-form-item label="离职原因">
          <el-input v-model="leaveForm.dimissionMessage" type="textarea" :rows="2" placeholder="可选" />
        </el-form-item>
        <el-form-item label="删号日期">
          <el-date-picker v-model="leaveForm.deleteAccountDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="删号操作人">
          <el-input v-model="leaveForm.deleteOperator" placeholder="可选" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="leaveVisible = false">取消</el-button>
        <el-button type="danger" :loading="leaving" @click="onLeaveSave">确认离职</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="transferVisible" title="调整站点" width="560px" top="5vh" destroy-on-close :close-on-click-modal="false">
      <el-form :model="transferForm" label-width="110px">
        <el-form-item label="骑手姓名">
          <el-input v-model="transferForm.staffName" disabled />
        </el-form-item>
        <el-form-item label="骑手ID">
          <el-input v-model="transferForm.knightId" disabled />
        </el-form-item>
        <el-form-item label="原站点">
          <el-input v-model="transferForm.fromDepartmentName" disabled />
        </el-form-item>
        <el-form-item label="调入站点" required>
          <el-select v-model="transferForm.toDepartmentId" placeholder="选择调入站点" clearable filterable style="width: 100%">
            <el-option v-for="t in teamOptions" :key="t.id" :label="t.name" :value="String(t.id)" />
          </el-select>
        </el-form-item>
        <el-form-item label="调站日期">
          <el-date-picker v-model="transferForm.transferDate" type="date" value-format="YYYY-MM-DD" placeholder="选择日期" style="width: 100%" />
        </el-form-item>
        <el-form-item label="调站操作人">
          <el-input v-model="transferForm.transferOperator" placeholder="可选" />
        </el-form-item>
        <el-form-item label="调站备注">
          <el-input v-model="transferForm.transferNote" type="textarea" :rows="2" placeholder="可选" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="transferVisible = false">取消</el-button>
        <el-button type="primary" :loading="transferring" @click="onTransferSave">确认调站</el-button>
      </template>
    </el-dialog>

    <el-drawer
      v-model="detailVisible" class="rm-profile-drawer" size="560px"
      title="骑手档案"
      :modal="false" modal-penetrable :close-on-click-modal="false" :lock-scroll="false"
    >
      <template v-if="selected">
        <div class="rm-detail-head">
          <div class="rm-avatar">{{ (selected.staffName || '骑').charAt(0) }}</div>
          <div class="rm-detail-id">
            <div class="rm-detail-name">{{ selected.staffName || '—' }}</div>
            <div class="rm-detail-sub">骑手ID {{ selected.knightId || '—' }}</div>
          </div>
          <el-tag :type="stateTagType(selected)" effect="light" size="small">
            {{ stateLabel(riderState(selected)) }}
          </el-tag>
        </div>
        <div class="rm-detail-actions">
          <template v-if="canWrite && riderState(selected) !== 'leave'">
            <el-button size="small" type="primary" @click="openEdit(selected)">编辑</el-button>
            <el-button size="small" @click="openTransfer(selected)">调站</el-button>
            <el-button size="small" type="danger" @click="openLeave(selected)">办理离职</el-button>
          </template>
          <el-button v-else-if="canWrite" size="small" type="success" @click="openRehire(selected)">复职登记</el-button>
          <el-button size="small" @click="revealPrice(selected)">查看单价</el-button>
        </div>
        <el-descriptions :column="1" border size="small" class="rm-desc">
          <el-descriptions-item label="站点">{{ displayCell(selected, 'departmentName') }}</el-descriptions-item>
          <el-descriptions-item label="手机号">{{ displayCell(selected, 'mobile') }}</el-descriptions-item>
          <el-descriptions-item label="证件类型">{{ displayCell(selected, 'idType') }}</el-descriptions-item>
          <el-descriptions-item label="证件号">{{ displayCell(selected, 'idNumber') }}</el-descriptions-item>
          <el-descriptions-item label="骑手属性">{{ displayCell(selected, 'riderAttribute') }}</el-descriptions-item>
          <el-descriptions-item label="入职来源">{{ displayCell(selected, 'entrySource') }}</el-descriptions-item>
          <el-descriptions-item label="入职日期">{{ displayCell(selected, 'entryDate') }}</el-descriptions-item>
          <el-descriptions-item v-if="displayCell(selected, 'applyDate')" label="申请日期">{{ displayCell(selected, 'applyDate') }}</el-descriptions-item>
          <el-descriptions-item v-if="riderState(selected) !== 'leave'" label="预离职日期">{{ displayCell(selected, 'preLeaveDate') }}</el-descriptions-item>
          <el-descriptions-item v-if="riderState(selected) === 'leave'" label="离职日期">{{ displayCell(selected, 'leaveDate') }}</el-descriptions-item>
          <el-descriptions-item v-if="riderState(selected) === 'leave'" label="离职原因">{{ displayCell(selected, 'dimissionMessage') }}</el-descriptions-item>
          <el-descriptions-item label="结算方式">{{ displayCell(selected, 'settlementMethod') }}</el-descriptions-item>
          <el-descriptions-item label="结算单价">{{ priceCell(selected) || (selected.hasSettlementPrice ? '点击查看' : '—') }}</el-descriptions-item>
          <el-descriptions-item label="备注">{{ displayCell(selected, 'remark') }}</el-descriptions-item>
          <el-descriptions-item label="更新时间">{{ displayCell(selected, 'refreshedAt') }}</el-descriptions-item>
        </el-descriptions>
        <div class="rm-timeline-head">
          <span>生命周期</span>
          <el-radio-group v-model="historyFilter" size="small">
            <el-radio-button value="all">全部</el-radio-button>
            <el-radio-button value="life">入离职</el-radio-button>
            <el-radio-button value="transfer">调站</el-radio-button>
            <el-radio-button value="correction">补正</el-radio-button>
          </el-radio-group>
        </div>
        <div v-loading="historyLoading" class="rm-timeline">
          <el-timeline v-if="filteredHistory.length">
            <el-timeline-item
              v-for="e in filteredHistory" :key="e.id"
              :timestamp="e.effectiveFrom || e.recordedAt" placement="top"
              :type="eventDot(e.eventType)"
            >
              <div class="rm-event-title">
                {{ eventLabel(e.eventType) }}
                <span class="rm-event-source">{{ sourceLabel(e.source) }}</span>
              </div>
              <div v-for="item in eventItems(e)" :key="item.label" class="rm-event-line">
                <span>{{ item.label }}</span><b>{{ item.value }}</b>
              </div>
              <div class="rm-event-meta">{{ e.recordedAt }} · {{ e.actor || '—' }}</div>
            </el-timeline-item>
          </el-timeline>
          <el-empty v-else description="暂无生命周期记录" :image-size="60" />
        </div>
      </template>
    </el-drawer>

    <el-dialog
      v-model="resultVisible" class="rider-import-result" title="批量导入结果"
      width="860px" top="5vh" destroy-on-close :close-on-click-modal="false"
    >
      <template v-if="importResult">
        <div class="imp-stats">
          <div class="imp-stat"><span>总行数</span><b>{{ importResult.total }}</b></div>
          <div class="imp-stat imp-ok"><span>成功</span><b>{{ importResult.successCount }}</b></div>
          <div class="imp-stat imp-fail"><span>失败</span><b>{{ importResult.failureCount }}</b></div>
        </div>
        <div class="imp-note">{{ importResult.note }}</div>
        <el-alert
          v-if="importResult.ignoredColumns && importResult.ignoredColumns.length"
          :title="`列「${importResult.ignoredColumns.join('、')}」由系统生成，已忽略`" type="info" :closable="false" show-icon
        />
        <el-alert v-if="skippedHint" :title="skippedHint" type="warning" :closable="false" show-icon />
        <el-tabs v-model="resultTab" class="imp-tabs">
          <el-tab-pane :label="`失败明细（${importResult.failureCount}）`" name="failures">
            <el-table :data="importResult.failures" height="340" stripe size="small" empty-text="没有失败记录">
              <el-table-column prop="line" label="行号" width="80" align="center" />
              <el-table-column prop="knightId" label="骑手ID" width="160" show-overflow-tooltip />
              <el-table-column prop="field" label="字段" width="120" show-overflow-tooltip />
              <el-table-column prop="reason" label="失败原因" min-width="300" show-overflow-tooltip />
            </el-table>
          </el-tab-pane>
          <el-tab-pane :label="`成功明细（${importResult.successCount}）`" name="successes">
            <el-table :data="importResult.successes" height="340" stripe size="small" empty-text="没有成功记录">
              <el-table-column prop="line" label="行号" width="80" align="center" />
              <el-table-column prop="knightId" label="骑手ID" width="160" show-overflow-tooltip />
              <el-table-column label="已更新字段" min-width="300" show-overflow-tooltip>
                <template #default="{ row }">{{ (row.fields || []).join('、') }}</template>
              </el-table-column>
            </el-table>
          </el-tab-pane>
        </el-tabs>
        <div class="imp-hint">
          只能识别以下列名，其余列自动跳过：{{ importColumns.join('、') }}（第一列必须为「骑手ID」）。
        </div>
      </template>
      <template #footer>
        <el-button @click="downloadTemplate">下载示例 CSV</el-button>
        <el-button type="primary" @click="resultVisible = false">关闭</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="columnSettingVisible" title="列设置" width="440px" top="12vh" destroy-on-close :close-on-click-modal="false">
      <div class="col-tip">勾选列表中显示的列。手机号、属性、来源等长尾字段始终可在骑手档案中查看。</div>
      <el-checkbox-group v-model="draftVisibleKeys" class="col-grid">
        <el-checkbox v-for="c in columnOptionRows" :key="c.key" :value="c.key" :disabled="draftVisibleKeys.length === 1 && draftVisibleKeys.includes(c.key)">
          {{ c.label }}
        </el-checkbox>
      </el-checkbox-group>
      <template #footer>
        <el-button @click="resetColumnSetting">恢复默认</el-button>
        <el-button @click="columnSettingVisible = false">取消</el-button>
        <el-button type="primary" @click="saveColumnSetting">保存</el-button>
      </template>
    </el-dialog>
  </div>
  </el-config-provider>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Search, Plus, UploadFilled, Setting, Loading, CircleCheck, WarningFilled } from '@element-plus/icons-vue';
import {
  KNIGHT_COLUMNS,
  KNIGHT_VISIBLE_KEYS,
  KNIGHT_VISIBLE_COLUMNS,
  KNIGHT_RIDER_ATTRIBUTES,
  KNIGHT_ENTRY_SOURCES,
  KNIGHT_SETTLEMENT_METHODS,
  KNIGHT_ID_TYPES,
} from '@aeolus/shared';
import {
  fetchRiderDetails, createRider, updateRider, fetchRiderSettlement, fetchRiderEmploymentHistory,
  importRidersCsv,
} from '@shared/api/riders.js';
import { fetchTeams } from '@shared/api/dashboards.js';
import { useAuthStore } from '@shared/stores/auth.js';

const auth = useAuthStore();
const canWrite = computed(() => auth.hasPerm('config:write'));

const importInput = ref(null);
const importing = ref(false);
const resultVisible = ref(false);
const resultTab = ref('failures');
const importResult = ref(null);
const importColumns = computed(() => [
  '骑手ID',
  ...KNIGHT_VISIBLE_COLUMNS.filter((c) => c.key !== 'knightId' && c.key !== 'refreshedAt').map((c) => c.label),
]);
const skippedHint = computed(() => {
  const cols = importResult.value?.skippedColumns || [];
  if (!cols.length) return '';
  const shown = cols.slice(0, 5).join('、');
  return `已跳过 ${cols.length} 个无法匹配的列：${shown}${cols.length > 5 ? ' 等' : ''}（仅更新能识别的列）`;
});

/** 默认展示的核心列；用户勾选结果存 localStorage，其余长尾字段收进档案抽屉。 */
const COLUMN_STORAGE_KEY = 'aeolus:riders:visible-columns';
const DEFAULT_VISIBLE_KEYS = ['staffName', 'workStatus', 'knightId', 'departmentName', 'entryDate'];
function readColumnPrefs() {
  try {
    const raw = localStorage.getItem(COLUMN_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length) return arr.filter((k) => KNIGHT_VISIBLE_KEYS.includes(k));
    }
  } catch { /* localStorage 不可用时回落默认列 */ }
  return DEFAULT_VISIBLE_KEYS.slice();
}
const visibleKeys = ref(readColumnPrefs());
const columnSettingVisible = ref(false);
const draftVisibleKeys = ref([]);
const COLUMN_LABEL_OVERRIDES = { workStatus: '状态', refreshedAt: '更新时间' };
const columnOptionRows = computed(() => KNIGHT_VISIBLE_COLUMNS.map((c) => ({
  ...c,
  label: COLUMN_LABEL_OVERRIDES[c.key] || c.label,
})));
function openColumnSetting() {
  draftVisibleKeys.value = visibleKeys.value.slice();
  columnSettingVisible.value = true;
}
function saveColumnSetting() {
  if (!draftVisibleKeys.value.length) { ElMessage.warning('至少保留一列'); return; }
  visibleKeys.value = KNIGHT_VISIBLE_KEYS.filter((k) => draftVisibleKeys.value.includes(k));
  try { localStorage.setItem(COLUMN_STORAGE_KEY, JSON.stringify(visibleKeys.value)); } catch { /* 忽略存储失败 */ }
  columnSettingVisible.value = false;
}
function resetColumnSetting() {
  draftVisibleKeys.value = DEFAULT_VISIBLE_KEYS.slice();
}
const FALLBACK_COLUMNS = [
  ...KNIGHT_COLUMNS,
  { key: 'workStatus', label: '状态' },
  { key: 'entryDate', label: '入职日期' },
  { key: 'applyDate', label: '申请日期' },
  { key: 'preLeaveDate', label: '预离职日期' },
  { key: 'leaveDate', label: '离职日期' },
  { key: 'dimissionMessage', label: '离职原因' },
  { key: 'idType', label: '证件类型' },
  { key: 'refreshedAt', label: '更新时间' },
];
const RIDER_ATTRIBUTES = KNIGHT_RIDER_ATTRIBUTES;
const ENTRY_SOURCES = KNIGHT_ENTRY_SOURCES;
const SETTLEMENT_METHODS = KNIGHT_SETTLEMENT_METHODS;
const ID_TYPES = KNIGHT_ID_TYPES;

const loading = ref(false);
const error = ref('');
const rows = ref([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(50);

const workStatus = ref('');
const teamSel = ref('');
const keyword = ref('');
const apiColumns = ref([]);
/** 结算单价真实值缓存：knightId -> 真实值；未命中则显示后端打码占位。 */
const revealedPrices = reactive({});
const priceLoading = reactive({});

const formVisible = ref(false);
const isEdit = ref(false);
const isRehire = ref(false);
const saving = ref(false);
const formRef = ref(null);
const submitError = ref('');
const submitSuccess = ref('');
/** 打开弹窗时的表单快照，用于判断是否有未保存改动。 */
const formSnapshot = ref('');
const form = reactive({
  knightId: '', staffName: '', mobile: '', departmentId: '', departmentName: '',
  riderAttribute: '', entrySource: '', sourceDetail: '',
  settlementMethod: '', settlementOther: '', settlementPrice: '', remark: '',
  idType: '身份证', idNumber: '', entryDate: todayStr(), preLeaveDate: '',
});
/** 只校验原本就标记为必填的两项，避免改变未标必填字段的业务语义。 */
const formRules = {
  knightId: [{ required: true, whitespace: true, message: '请输入骑手ID', trigger: ['blur', 'change'] }],
  staffName: [
    { required: true, whitespace: true, message: '请输入骑手姓名', trigger: ['blur', 'change'] },
    { max: 30, message: '骑手姓名不超过 30 个字符', trigger: ['blur', 'change'] },
  ],
};
const formIntro = computed(() => ({
  title: isRehire.value ? '确认复职信息后提交，原离职记录会保留' : (isEdit.value ? '修改骑手档案，保存后立即生效' : '填写骑手档案，带 * 为必填项'),
  desc: isRehire.value ? '复职日期默认今天，可修改；提交后将生成复职事件' : '其它信息可在骑手档案中随时补充',
}));

const leaveVisible = ref(false);
const leaving = ref(false);
const leaveForm = reactive({
  knightId: '', staffName: '', departmentName: '',
  applyDate: todayStr(), preLeaveDate: '', leaveDate: '', dimissionMessage: '',
  deleteAccountDate: '', deleteOperator: '',
});

const transferVisible = ref(false);
const transferring = ref(false);
const transferForm = reactive({
  knightId: '', staffName: '', fromDepartmentName: '',
  toDepartmentId: '', transferDate: todayStr(), transferOperator: '', transferNote: '',
});

const detailVisible = ref(false);

/** 右侧档案面板：选中骑手 + 该骑手的生命周期事件。 */
const selected = ref(null);
const historyRows = ref([]);
const historyLoading = ref(false);
const historyFilter = ref('all');
const EVENT_LABELS = {
  entry: '入职', leave_apply: '申请离职', leave: '离职',
  rehire: '复职', transfer: '调站', correction: '补正',
};
const SOURCE_LABELS = { manual: '人工办理', upstream: '风神同步', backfill: '历史回填' };
const LIFE_EVENTS = ['entry', 'leave_apply', 'leave', 'rehire'];
const filteredHistory = computed(() => {
  if (historyFilter.value === 'all') return historyRows.value;
  if (historyFilter.value === 'life') return historyRows.value.filter((e) => LIFE_EVENTS.includes(e.eventType));
  return historyRows.value.filter((e) => e.eventType === historyFilter.value);
});

const teamsAll = ref([]);
const teamOptions = computed(() => teamsAll.value);

/** 站点名称只认「风神站点目录」取数基座下发的 options，不拿 ID 兜底。 */
function teamNameById(id) {
  if (!id) return '';
  return teamOptions.value.find((t) => String(t.id) === String(id))?.name || '';
}

function onDepartmentChange(id) {
  form.departmentName = teamNameById(id);
}

const columns = computed(() => {
  const source = apiColumns.value.length ? apiColumns.value : FALLBACK_COLUMNS;
  return visibleKeys.value
    .map((key) => source.find((c) => c.key === key))
    .filter(Boolean);
});

/** 状态文案唯一事实源：筛选 tab、表格状态列、空态提示共用，消除三处口径漂移。 */
const STATUS_LABELS = { active: '在职', applied: '申请离职', leave: '离职' };
const STATUS_TAB_LABELS = { '1': STATUS_LABELS.active, applied: STATUS_LABELS.applied, '2': STATUS_LABELS.leave };
const emptyText = computed(() => {
  const label = STATUS_TAB_LABELS[workStatus.value];
  return label ? `暂无${label}骑手` : '暂无骑手';
});

function colWidth(key) {
  return ['departmentName', 'idNumber', 'refreshedAt', 'sourceDetail', 'remark', 'dimissionMessage'].includes(key) ? 180 : 120;
}

function cellText(v) {
  return v === undefined || v === null || v === '' ? '—' : String(v);
}

function riderState(row) {
  if (!row) return 'active';
  if (String(row.workStatus) === '2' && row.leaveDate) return 'leave';
  if (String(row.workStatus) !== '2' && !row.leaveDate && (row.applyDate || row.preLeaveDate)) return 'applied';
  return 'active';
}

function stateLabel(state) { return STATUS_LABELS[state] || STATUS_LABELS.active; }
function stateTagType(row) {
  return { active: 'success', applied: 'warning', leave: 'info' }[riderState(row)] || 'info';
}

const SETTLEMENT_KEYS = ['settlementMethod', 'settlementPrice'];
function displayCell(row, key) {
  const v = row[key];
  if (key === 'workStatus') return stateLabel(riderState(row));
  if (['entryDate', 'applyDate', 'leaveDate', 'preLeaveDate'].includes(key) && v instanceof Date && !Number.isNaN(v.getTime())) {
    const p = (n) => String(n).padStart(2, '0');
    return `${v.getUTCFullYear()}-${p(v.getUTCMonth() + 1)}-${p(v.getUTCDate())}`;
  }
  if (['createdAt', 'updatedAt', 'refreshedAt'].includes(key) && typeof v === 'number') {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) {
      const p = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }
  }
  // 结算字段仅对兼职有意义：全职留空属于「不适用」，其余空值才是「无数据（—）」。
  if ((v === undefined || v === null || v === '') && SETTLEMENT_KEYS.includes(key) && row.riderAttribute !== '兼职') return '不适用';
  return cellText(v);
}

function priceMasked(row) {
  return !!row.hasSettlementPrice
    && !(Object.prototype.hasOwnProperty.call(revealedPrices, row.knightId));
}

function priceCell(row) {
  if (Object.prototype.hasOwnProperty.call(revealedPrices, row.knightId)) {
    return revealedPrices[row.knightId] || '—';
  }
  return '';
}

async function revealPrice(row) {
  const kid = row.knightId;
  if (!kid || priceLoading[kid]) return;
  priceLoading[kid] = true;
  try {
    const res = await fetchRiderSettlement(kid);
    if (res && res.ok === false) {
      ElMessage.error(res.error || '查看结算单价失败');
      return;
    }
    revealedPrices[kid] = res?.settlementPrice || '';
  } catch (e) {
    ElMessage.error(e.message || '查看结算单价失败');
  } finally {
    delete priceLoading[kid];
  }
}

async function loadTeams() {
  try {
    const t = await fetchTeams();
    teamsAll.value = (t && t.teams) || [];
  } catch { /* 站点目录失败不阻塞明细展示 */ }
}

/** 页面只读 rider_roster：筛选、分页、权限过滤都在后端 SQL 层完成。 */
async function load() {
  loading.value = true;
  error.value = '';
  for (const k of Object.keys(revealedPrices)) delete revealedPrices[k];
  try {
    const res = await fetchRiderDetails({
      keyword: keyword.value.trim(),
      team: teamSel.value,
      workStatus: workStatus.value,
      page: page.value,
      pageSize: pageSize.value,
    });
    if (res && res.ok === false) {
      error.value = res.error || '加载失败';
      rows.value = [];
      total.value = 0;
      selected.value = null;
      historyRows.value = [];
      detailVisible.value = false;
      return;
    }
    rows.value = (res && res.rows) || [];
    total.value = (res && res.total) || 0;
    apiColumns.value = (res && res.columns) || [];
    syncSelection();
  } catch (e) {
    error.value = e.message || '加载失败';
    rows.value = [];
    total.value = 0;
    selected.value = null;
    historyRows.value = [];
    detailVisible.value = false;
  } finally {
    loading.value = false;
  }
}

function rowClass({ row }) {
  return selected.value && selected.value.knightId === row.knightId ? 'rm-row-active' : '';
}

function syncSelection() {
  const kid = selected.value?.knightId;
  if (!kid) return;
  const found = rows.value.find((r) => r.knightId === kid);
  selected.value = found || null;
  if (found) loadHistory(found.knightId);
  else {
    historyRows.value = [];
    detailVisible.value = false;
  }
}

function selectRow(row) {
  selected.value = row;
  detailVisible.value = true;
  historyFilter.value = 'all';
  loadHistory(row.knightId);
}

function onDocumentClick(event) {
  if (!detailVisible.value) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest('.rm-profile-drawer, .el-dialog, .el-table__row')) return;
  detailVisible.value = false;
}

async function loadHistory(knightId) {
  if (!knightId) { historyRows.value = []; return; }
  historyLoading.value = true;
  try {
    const res = await fetchRiderEmploymentHistory(knightId, 1, 100);
    historyRows.value = res && res.ok ? (res.rows || []) : [];
  } catch {
    historyRows.value = [];
  } finally {
    historyLoading.value = false;
  }
}

function eventLabel(t) { return EVENT_LABELS[t] || t || '—'; }
function sourceLabel(s) { return SOURCE_LABELS[s] || s || '—'; }
function eventDot(t) {
  return { entry: 'success', rehire: 'success', leave_apply: 'warning', leave: 'danger', transfer: 'warning', correction: 'info' }[t] || 'info';
}

function eventItems(e) {
  const p = e.payload || {};
  const items = [];
  if (p.toDepartmentName || p.departmentName) items.push({ label: '站点', value: p.toDepartmentName || p.departmentName });
  if (p.applyDate) items.push({ label: '申请日期', value: p.applyDate });
  if (p.preLeaveDate) items.push({ label: '预离职日期', value: p.preLeaveDate });
  if (e.eventType === 'leave' && p.dimissionMessage) items.push({ label: '离职原因', value: p.dimissionMessage });
  if (p.field) items.push({ label: '补正', value: `${p.oldValue || '—'} → ${p.newValue || '—'}` });
  if (!items.length) items.push({ label: '日期', value: e.effectiveFrom || '—' });
  return items;
}

function openRehire(row) {
  if (!row) return;
  isEdit.value = false;
  isRehire.value = true;
  emptyForm();
  for (const key of EDIT_FIELDS) form[key] = row[key] ?? '';
  if (!form.idType) form.idType = '身份证';
  if (!form.departmentName || form.departmentName === form.departmentId) {
    form.departmentName = teamNameById(form.departmentId);
  }
  form.settlementPrice = row.settlementPrice ?? '';
  if (form.settlementMethod && !SETTLEMENT_METHODS.includes(form.settlementMethod)) {
    form.settlementOther = form.settlementMethod;
    form.settlementMethod = '其他';
  } else {
    form.settlementOther = '';
  }
  form.entryDate = todayStr();
  form.preLeaveDate = '';
  prepareFormDialog();
  formVisible.value = true;
}

function reload() {
  page.value = 1;
  load();
}

let searchTimer = null;
function onKeywordInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => reload(), 300);
}
onUnmounted(() => {
  clearTimeout(searchTimer);
  document.removeEventListener('click', onDocumentClick);
});

function onRiderAttributeChange() {
  if (form.riderAttribute !== '兼职') {
    form.settlementMethod = '';
    form.settlementOther = '';
    form.settlementPrice = '';
  }
}

function onSettlementMethodChange() {
  if (form.settlementMethod !== '其他') form.settlementOther = '';
  if (!form.settlementMethod) form.settlementPrice = '';
}

const EDIT_FIELDS = [
  'knightId', 'staffName', 'mobile', 'departmentId', 'departmentName',
  'riderAttribute', 'entrySource', 'sourceDetail', 'settlementMethod',
  'settlementPrice', 'remark', 'idType', 'idNumber', 'entryDate', 'preLeaveDate',
];

function emptyForm() {
  Object.assign(form, {
    knightId: '', staffName: '', mobile: '', departmentId: '', departmentName: '',
    riderAttribute: '', entrySource: '', sourceDetail: '',
    settlementMethod: '', settlementOther: '', settlementPrice: '', remark: '',
    idType: '身份证', idNumber: '', entryDate: todayStr(), preLeaveDate: '',
  });
}

function openImport() {
  importInput.value?.click();
}

async function onImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  if (!/\.csv$/i.test(file.name)) { ElMessage.error('仅支持 CSV 文件（.csv）'); return; }
  if (file.size > 8 * 1024 * 1024) { ElMessage.error('CSV 文件不能超过 8 MB'); return; }
  importing.value = true;
  try {
    const res = await importRidersCsv(file);
    if (res && res.ok === false) { ElMessage.error(res.error || '导入失败'); return; }
    importResult.value = res;
    resultTab.value = 'failures';
    resultVisible.value = true;
    if (res?.successCount) reload();
  } catch (e) {
    ElMessage.error(e.message || '导入失败');
  } finally {
    importing.value = false;
  }
}

function downloadTemplate() {
  const lines = [importColumns.value, importColumns.value.map((h, i) => (i === 0 ? '示例骑手ID' : ''))];
  const csv = '\uFEFF' + lines
    .map((cells) => cells.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = '骑手批量导入示例.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** 每次打开弹窗重置反馈态并留存快照，供取消/关闭时判断是否需要二次确认。 */
function prepareFormDialog() {
  submitError.value = '';
  submitSuccess.value = '';
  saving.value = false;
  formSnapshot.value = JSON.stringify(form);
}
function clearFormFeedback() { submitError.value = ''; submitSuccess.value = ''; }
function isFormDirty() { return JSON.stringify(form) !== formSnapshot.value; }

function requestCloseForm() {
  if (saving.value || submitSuccess.value) return;
  if (!isFormDirty()) { formVisible.value = false; clearFormFeedback(); return; }
  ElMessageBox.confirm('填写内容尚未保存，确定放弃本次编辑吗？', '放弃编辑', {
    type: 'warning', confirmButtonText: '放弃', cancelButtonText: '继续填写',
  }).then(() => {
    formVisible.value = false;
    clearFormFeedback();
  }).catch(() => {});
}

function onFormBeforeClose(done) {
  if (saving.value || submitSuccess.value) { ElMessage.warning('正在提交，请稍候'); return; }
  if (!isFormDirty()) { clearFormFeedback(); done(); return; }
  ElMessageBox.confirm('填写内容尚未保存，确定放弃本次编辑吗？', '放弃编辑', {
    type: 'warning', confirmButtonText: '放弃', cancelButtonText: '继续填写',
  }).then(() => { clearFormFeedback(); done(); }).catch(() => {});
}

/** 先走 Element Plus 行内校验（定位首个错误字段），再执行原有保存流程。 */
async function submitForm() {
  if (saving.value || submitSuccess.value) return;
  submitError.value = '';
  if (!formRef.value) { await onSave(); return; }
  const valid = await new Promise((resolve) => formRef.value.validate((ok) => resolve(!!ok)));
  if (!valid) { ElMessage.warning('请先修正标红的必填项'); return; }
  await onSave();
}

function openCreate() {
  isEdit.value = false;
  isRehire.value = false;
  emptyForm();
  if (teamSel.value) {
    form.departmentId = teamSel.value;
    form.departmentName = teamNameById(teamSel.value);
  }
  prepareFormDialog();
  formVisible.value = true;
}

function openEdit(row) {
  isEdit.value = true;
  isRehire.value = false;
  emptyForm();
  for (const key of EDIT_FIELDS) form[key] = row[key] ?? '';
  if (!form.idType) form.idType = '身份证';
  if (!form.departmentName || form.departmentName === form.departmentId) {
    form.departmentName = teamNameById(form.departmentId);
  }
  form.settlementPrice = row.settlementPrice ?? '';
  if (form.settlementMethod && !SETTLEMENT_METHODS.includes(form.settlementMethod)) {
    form.settlementOther = form.settlementMethod;
    form.settlementMethod = '其他';
  } else {
    form.settlementOther = '';
  }
  prepareFormDialog();
  formVisible.value = true;
}

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function onSave() {
  if (saving.value || submitSuccess.value) return;
  if (!form.knightId.trim()) { submitError.value = '请输入骑手ID'; ElMessage.warning('请输入骑手ID'); return; }
  if (!form.staffName.trim()) { submitError.value = '请输入骑手姓名'; ElMessage.warning('请输入骑手姓名'); return; }
  submitError.value = '';
  saving.value = true;
  try {
    const payload = { ...form };
    if (payload.riderAttribute !== '兼职') {
      payload.settlementMethod = '';
      payload.settlementPrice = '';
    } else if (payload.settlementMethod === '其他') {
      payload.settlementMethod = payload.settlementOther || '';
    }
    delete payload.settlementOther;
    let res;
    if (isRehire.value) {
      res = await updateRider({
        ...payload,
        workStatus: '1',
        entryDate: payload.entryDate || todayStr(),
        applyDate: '',
        preLeaveDate: '',
        leaveDate: '',
        dimissionMessage: '',
        deleteAccountDate: '',
        deleteOperator: '',
      });
    } else {
      res = isEdit.value ? await updateRider(payload) : await createRider(payload);
    }
    if (res && res.ok === false) {
      submitError.value = res.error || '保存失败';
      ElMessage.error(submitError.value);
      return;
    }
    const successText = isRehire.value ? '已复职' : (isEdit.value ? '已保存骑手' : '已新增骑手');
    submitSuccess.value = successText;
    formSnapshot.value = JSON.stringify(form);
    ElMessage.success(successText);
    if (isRehire.value || !isEdit.value) workStatus.value = '';
    reload();
    // 成功态停留片刻再关闭，避免用户感觉不到反馈；期间按钮保持锁定防重复提交。
    window.setTimeout(() => { formVisible.value = false; clearFormFeedback(); }, 800);
  } catch (e) {
    submitError.value = e.message || '保存失败';
    ElMessage.error(submitError.value);
  } finally {
    saving.value = false;
  }
}

function openHistory(row) {
  selectRow(row);
}

function openLeave(row) {
  Object.assign(leaveForm, {
    knightId: row.knightId || '',
    staffName: row.staffName || '',
    departmentName: row.departmentName || '',
    applyDate: row.applyDate || todayStr(),
    preLeaveDate: row.preLeaveDate || '',
    leaveDate: '',
    dimissionMessage: row.dimissionMessage || '',
    deleteAccountDate: row.deleteAccountDate || '',
    deleteOperator: auth.name || auth.user || '',
  });
  leaveVisible.value = true;
}

async function onLeaveSave() {
  // 没填实际离职日期只记录离职申请，骑手仍属于在职。
  const hasLeaveDate = !!leaveForm.leaveDate;
  const confirmText = hasLeaveDate
    ? `确认办理离职？「${leaveForm.staffName || ''}」(ID ${leaveForm.knightId || ''}) 将标记为离职。`
    : `确认记录离职申请？「${leaveForm.staffName || ''}」仍保持在职，仅登记申请与预离职日期。`;
  try {
    await ElMessageBox.confirm(confirmText, hasLeaveDate ? '离职二次确认' : '离职申请二次确认', {
      type: 'warning', confirmButtonText: '确认提交', cancelButtonText: '返回修改',
    });
  } catch { return; }

  leaving.value = true;
  try {
    const res = await updateRider({
      knightId: leaveForm.knightId,
      workStatus: hasLeaveDate ? '2' : '1',
      applyDate: leaveForm.applyDate,
      preLeaveDate: leaveForm.preLeaveDate,
      leaveDate: leaveForm.leaveDate,
      dimissionMessage: leaveForm.dimissionMessage,
      deleteAccountDate: leaveForm.deleteAccountDate,
      deleteOperator: leaveForm.deleteOperator,
    });
    if (res && res.ok === false) {
      ElMessage.error(res.error || '离职操作失败');
      return;
    }
    ElMessage.success(hasLeaveDate ? '已办理离职' : '已记录离职申请，骑手仍在职');
    leaveVisible.value = false;
    reload();
  } catch (e) {
    ElMessage.error(e.message || '离职操作失败');
  } finally {
    leaving.value = false;
  }
}

function openTransfer(row) {
  Object.assign(transferForm, {
    knightId: row.knightId || '',
    staffName: row.staffName || '',
    fromDepartmentName: row.departmentName || '',
    toDepartmentId: '',
    transferDate: todayStr(),
    transferOperator: auth.name || auth.user || '',
    transferNote: '',
  });
  transferVisible.value = true;
}

async function onTransferSave() {
  if (!transferForm.toDepartmentId) { ElMessage.warning('请选择调入站点'); return; }
  const target = teamOptions.value.find((t) => String(t.id) === transferForm.toDepartmentId);
  if (!target) { ElMessage.warning('调入站点无效，请重新选择'); return; }
  transferring.value = true;
  try {
    const res = await updateRider({
      knightId: transferForm.knightId,
      departmentId: transferForm.toDepartmentId,
      departmentName: target.name,
      transferDate: transferForm.transferDate,
      transferOperator: transferForm.transferOperator,
      transferNote: transferForm.transferNote,
    });
    if (res && res.ok === false) {
      ElMessage.error(res.error || '调站操作失败');
      return;
    }
    ElMessage.success('已调站');
    transferVisible.value = false;
    reload();
  } catch (e) {
    ElMessage.error(e.message || '调站操作失败');
  } finally {
    transferring.value = false;
  }
}

onMounted(() => {
  loadTeams();
  load();
  document.addEventListener('click', onDocumentClick);
});
</script>

<style scoped>
.rm { padding: var(--sp-20); height: 100%; display: flex; flex-direction: column; gap: var(--sp-12); }
.rm-bar { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.v-title { margin: 0; font-size: var(--el-font-size-extra-large); }
.rm-sel { width: 150px; }
.rm-search { width: 230px; }
.rm-actions { margin-left: auto; display: flex; align-items: center; gap: var(--sp-12); }
.rm-add { margin-left: 0; }

.rm-list { display: flex; flex-direction: column; flex: 1; min-width: 0; min-height: 0; }
.rm-filter-row { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); padding-bottom: var(--sp-8); }
.rm-filter-left { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.rm-hint { margin-bottom: var(--sp-12); }
.rm-table-card { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.rm-table {
  --el-table-header-bg-color: var(--el-fill-color-lighter);
  --el-table-header-text-color: var(--el-text-color-regular);
  border-radius: var(--el-border-radius-base);
}
.rm-table :deep(.rm-row-active) { --el-table-tr-bg-color: var(--el-color-primary-light-9); }
.rm-state { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.rm-state-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.rm-state--active { color: var(--el-text-color-regular); }
.rm-state--active .rm-state-dot { background: var(--el-color-success); }
.rm-state--applied { color: var(--el-color-warning); }
.rm-state--applied .rm-state-dot { background: var(--el-color-warning); }
.rm-state--leave { color: var(--el-text-color-placeholder); }
.rm-state--leave .rm-state-dot { background: var(--el-text-color-placeholder); }
.rm-pager { display: flex; justify-content: flex-end; padding-top: var(--sp-12); }

.form-tip { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); line-height: 1.4; padding-top: var(--sp-4); }
.form-gap { margin-top: var(--sp-8); }
.rm-form-grouped :deep(.rm-group-title) { margin: 4px 0 12px; }
.rm-form-grouped :deep(.rm-group-title .el-divider__text) { color: var(--el-text-color-primary); font-weight: 600; }
.rm-group-empty { padding: 0 0 12px; }
.rm-form-intro { margin-bottom: var(--sp-12); }
.rm-form-intro-title { font-size: 13px; font-weight: 600; color: var(--el-text-color-primary); }
.rm-form-intro-desc { margin-top: 2px; font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); }
.rm-form-alert { margin-bottom: var(--sp-12); }
.rm-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--sp-16); }
.rm-form-grid .rm-span-2 { grid-column: 1 / -1; }
.col-tip { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); line-height: 1.5; margin-bottom: var(--sp-12); }
.col-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--sp-8) 0; }
</style>

<!-- 抽屉内容默认 teleport 到 body，scoped 样式无法命中，这里用全局样式。 -->
<style>
/* 弹窗/抽屉内容默认 teleport 到 body，容器级样式走全局作用域。 */
.rm-form-dialog {
  width: min(720px, calc(100vw - 32px)) !important;
  position: absolute !important;
  left: calc((100vw - min(720px, 100vw - 32px)) / 2) !important;
  top: 5vh !important; margin: 0 !important; transform: none !important;
}
.rm-form-dialog .el-dialog__header { padding: var(--sp-16) var(--sp-20) var(--sp-12); border-bottom: 1px solid var(--el-border-color-lighter); }
.rm-form-dialog .el-dialog__title { font-weight: 700; }
.rm-form-dialog .el-dialog__body { padding: var(--sp-16) var(--sp-20); max-height: min(66vh, 620px); overflow-y: auto; }
.rm-form-dialog .el-dialog__footer { padding: var(--sp-12) var(--sp-20); border-top: 1px solid var(--el-border-color-lighter); }
.rm-form-dialog .rm-form-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); flex-wrap: wrap; }
.rm-form-dialog .rm-form-status { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--el-text-color-secondary); }
.rm-form-dialog .rm-form-status.is-error { color: var(--el-color-danger); }
.rm-form-dialog .rm-form-status.is-success { color: var(--el-color-success); }
.rm-form-dialog .rm-form-actions { display: flex; gap: var(--sp-8); margin-left: auto; }
@media (max-width: 640px) {
  .rm-form-dialog { width: calc(100vw - 24px) !important; left: 12px !important; }
  .rm-form-dialog .el-dialog__header { padding: 14px 14px 10px; }
  .rm-form-dialog .el-dialog__body { padding: 14px; max-height: 68vh; }
  .rm-form-dialog .el-dialog__footer { padding: 12px 14px; }
  .rm-form-dialog .el-form-item { display: block; }
  .rm-form-dialog .el-form-item__label { display: block; float: none; width: auto !important; text-align: left; padding: 0 0 4px; line-height: 1.4; }
  .rm-form-dialog .el-form-item__content { margin-left: 0 !important; }
  .rm-form-dialog .rm-form-grid { grid-template-columns: 1fr; }
  .rm-form-dialog .rm-span-2 { grid-column: auto; }
  .rm-form-dialog .rm-form-footer { flex-direction: column; align-items: stretch; }
  .rm-form-dialog .rm-form-actions { margin-left: 0; justify-content: flex-end; }
}

.rm-profile-drawer .el-drawer__title { font-weight: 700; }
.rm-profile-drawer .el-drawer__body { padding: var(--sp-16); }
.rm-detail-head {
  display: flex;
  align-items: center;
  gap: var(--sp-12);
  padding-bottom: var(--sp-12);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.rm-avatar {
  width: 40px; height: 40px; flex: none; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: var(--el-color-primary-light-8); color: var(--el-color-primary);
  font-size: 18px; font-weight: 600;
}
.rm-detail-id { flex: 1; min-width: 0; }
.rm-detail-name { font-size: 16px; font-weight: 600; color: var(--el-text-color-primary); }
.rm-detail-sub { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 2px; }
.rm-detail-actions { display: flex; flex-wrap: wrap; gap: var(--sp-8); padding: var(--sp-12) 0; border-bottom: 1px solid var(--el-border-color-lighter); }
.rm-desc { margin-top: var(--sp-12); }
.rm-desc .el-descriptions__label { width: 84px; color: var(--el-text-color-secondary); }
.rm-timeline-head {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8);
  margin: var(--sp-16) 0 var(--sp-8); font-weight: 600;
}
.rm-timeline { padding-top: var(--sp-8); }
.rm-event-title { font-size: 13px; font-weight: 600; }
.rm-event-source { margin-left: 6px; font-size: 11px; font-weight: 400; color: var(--el-text-color-secondary); }
.rm-event-line { display: flex; gap: 8px; font-size: 12px; line-height: 1.8; color: var(--el-text-color-secondary); }
.rm-event-line b { color: var(--el-text-color-primary); font-weight: 500; }
.rm-event-meta { margin-top: 2px; font-size: 11px; color: var(--el-text-color-placeholder); }

/* 批量导入结果弹窗 teleport 到 body，样式走全局作用域 */
.rider-import-result .imp-stats { display: flex; gap: var(--sp-12); margin-bottom: var(--sp-12); }
.rider-import-result .imp-stat {
  flex: 1; padding: var(--sp-12); border-radius: var(--el-border-radius-base);
  background: var(--el-fill-color-light); text-align: center;
}
.rider-import-result .imp-stat span { display: block; font-size: 12px; color: var(--el-text-color-secondary); }
.rider-import-result .imp-stat b { display: block; margin-top: 4px; font-size: 22px; }
.rider-import-result .imp-ok b { color: var(--el-color-success); }
.rider-import-result .imp-fail b { color: var(--el-color-danger); }
.rider-import-result .imp-note { font-size: 12px; color: var(--el-text-color-secondary); margin-bottom: var(--sp-12); }
.rider-import-result .imp-tabs { margin-top: var(--sp-8); }
.rider-import-result .imp-hint {
  margin-top: var(--sp-12); font-size: 12px; line-height: 1.6;
  color: var(--el-text-color-secondary); word-break: break-all;
}
</style>
