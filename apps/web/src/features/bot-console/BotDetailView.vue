<template>
  <div class="bl">
    <!-- 顶部操作栏 -->
    <div class="bl-top">
      <div class="bl-top-left">
        <span class="bl-name" @click="rename">
          {{ draft.name || (current ? current.id : '机器人') }}
          <el-icon class="bl-edit"><EditPen /></el-icon>
        </span>
        <span v-if="formErrors.name" class="bl-field-error">{{ formErrors.name }}</span>
        <span class="bl-status" role="status" aria-live="polite">
          <el-icon v-if="enablePending" class="is-loading"><Loading /></el-icon>
          <i v-else class="bl-dot" :class="draft.enable ? 'on' : ''" />
          {{ enableStatusText }}
        </span>
        <el-switch :model-value="draft.enable" :disabled="saving || enablePending" @change="onEnableChange" />
      </div>
      <div class="bl-top-right">
        <AdapterEventDebugDialog :bot-id="current?.id || ''" :adapter-label="adapterDisplayName" />
        <el-button
          size="small" type="primary" :loading="saving"
          :disabled="!dirty || saving || enablePending"
          @click="save"
        >{{ saveLabel }}</el-button>
        <el-button size="small" type="danger" plain @click="remove"><el-icon><Delete /></el-icon>删除</el-button>
      </div>
    </div>

    <!-- 主 Tab -->
    <el-tabs v-model="tab" class="bl-tabs">
      <el-tab-pane name="config">
        <template #label><span class="bl-tab-label"><el-icon><Setting /></el-icon>配置</span></template>
        <div class="bl-grid" v-if="current">
          <!-- 左栏：适配器配置 -->
          <div class="bl-card">
            <div class="bl-card-title">适配器配置</div>
            <div class="bl-card-desc">配置所选平台适配器</div>

            <div class="bl-field">
              <label class="bl-label">平台/适配器选择 <span class="bl-req">*</span></label>
              <div class="bl-row">
                <el-select v-model="draft.adapter" size="default" style="width: 100%" filterable @change="onAdapterChange">
                  <!-- 选中态也要带徽标：同一平台的新旧适配器显示名完全相同（都是「Discord」），
                       只看文字分不出选的是哪一条（对齐 LangBot SelectTrigger 的渲染）。 -->
                  <template #label="{ label }">
                    <div class="bl-adapter-option">
                      <img v-if="iconOf(activeManifest)" :src="iconOf(activeManifest)" class="bl-adapter-icon" alt="" />
                      <span class="bl-adapter-name">{{ activeManifest?.label || label }}</span>
                      <el-tag v-if="activeManifest?.legacy" size="small" type="warning" effect="plain">过时</el-tag>
                      <el-tag
                        v-if="activeManifest?.communityMaintained"
                        size="small"
                        type="info"
                        effect="plain"
                        title="由社区维护，LangBot 官方不负责维护，也不在官方测试范围内。"
                      >社区维护</el-tag>
                      <el-tag
                        v-if="activeManifest && !activeManifest.supported"
                        size="small"
                        type="info"
                        effect="plain"
                        title="本项目没有该渠道的网关实现，保存后只保留配置，不会建连。"
                      >未实现</el-tag>
                    </div>
                  </template>
                  <el-option-group v-for="g in adapterGroups" :key="g.key" :label="g.label">
                    <el-option v-for="c in g.items" :key="c.type" :label="c.label" :value="c.type">
                      <div class="bl-adapter-option">
                        <img v-if="iconOf(c)" :src="iconOf(c)" class="bl-adapter-icon" alt="" />
                        <span class="bl-adapter-name">{{ c.label }}</span>
                        <el-tag v-if="c.legacy" size="small" type="warning" effect="plain">过时</el-tag>
                        <el-tag
                          v-if="c.communityMaintained"
                          size="small"
                          type="info"
                          effect="plain"
                          title="由社区维护，LangBot 官方不负责维护，也不在官方测试范围内。"
                        >社区维护</el-tag>
                        <el-tag
                          v-if="!c.supported"
                          size="small"
                          type="info"
                          effect="plain"
                          title="本项目没有该渠道的网关实现，保存后只保留配置，不会建连。"
                        >未实现</el-tag>
                      </div>
                    </el-option>
                  </el-option-group>
                </el-select>
                <a class="bl-doc" :href="adapterDoc(draft.adapter)" target="_blank">查看文档 <el-icon><TopRight /></el-icon></a>
              </div>
              <div v-if="formErrors.adapter" class="bl-field-error">{{ formErrors.adapter }}</div>
              <div class="bl-hint">{{ adapterNote(draft.adapter) }}</div>
              <div v-if="capabilityLabels(draft.adapter)" class="bl-hint">
                支持能力：{{ capabilityLabels(draft.adapter) }}
              </div>
              <div v-if="hasLegacyAdapters" class="bl-hint bl-legacy-hint">
                <span>旧版适配器</span>
                <BotLegacyAdapterHelp />
              </div>
              <div v-if="activeManifest && !activeManifest.supported" class="bl-hint bl-warn">当前适配器无网关实现，保存后仅保留配置，不会建连。</div>
            </div>

            <!-- 接入方式（对齐 LangBot BotForm 的 connectionMode ToggleGroup）：位于整个动态表单之前 -->
            <BotConnectionMode
              :model-value="connectionMode"
              :modes="connectionModes"
              @update:model-value="setConnectionMode"
            />

            <div v-if="loginInfo" class="bl-app-card">
              <div class="bl-app-icon"><el-icon><Grid /></el-icon></div>
              <div class="bl-app-body">
                <div class="bl-app-title">{{ loginInfo.label }} <el-tag size="small" type="warning" effect="dark">推荐</el-tag></div>
                <div class="bl-app-desc">{{ loginInfo.description || '按平台文档创建应用并自动填写机器人身份信息。' }}</div>
              </div>
              <el-button size="small" type="primary" @click="qrLoginSupported ? (qrOpen = true) : createApp()">
                {{ qrLoginSupported ? '开始扫码' : '开始' }}
              </el-button>
            </div>

            <!-- 扫码登录弹窗（对齐 LangBot QrCodeLoginDialog）：成功回填令牌等凭据 -->
            <QrCodeLoginDialog
              v-model:open="qrOpen"
              :platform="loginInfo?.loginPlatform || 'weixin'"
              @success="onQrLoginSuccess"
            />

            <div v-if="clientIdField" class="bl-field">
              <label class="bl-label">{{ clientIdField.label }} <span v-if="clientIdField.required" class="bl-req">*</span></label>
              <el-input :model-value="draft.adapter_config.clientId || ''"
                :placeholder="clientIdField.placeholder || clientIdField.label"
                @update:model-value="(v) => draft.adapter_config.clientId = v" />
              <div v-if="clientIdField.description" class="bl-hint">{{ clientIdField.description }}</div>
            </div>
            <div v-if="secretField" class="bl-field">
              <label class="bl-label">{{ secretField.label }} <span v-if="secretField.required" class="bl-req">*</span></label>
              <el-input v-model="draft.secret" type="password" show-password
                :placeholder="current.adapter_config.hasSecret ? '已配置，保持 ****** 或留空表示不修改' : (secretField.placeholder || secretField.label)" />
              <div class="bl-hint">提交 ****** 或留空表示沿用已保存的密钥，明文永不回显。</div>
            </div>

            <DynamicCredentialField
              v-for="f in visibleConfigFields"
              :key="f.key"
              :field="f"
              :model-value="draft.adapter_config.extra?.[f.key]"
              :disabled="fieldState(f).disabled"
              :disabled-tooltip="fieldState(f).tooltip"
              @update:model-value="setExtra(f.key, $event)"
            />

            <div v-if="supportsTyping" class="bl-toggle-card">
              <div>
                <div class="bl-toggle-title">使用卡片回复</div>
                <div class="bl-toggle-desc">使用内置 A2UI 卡片提供 Markdown、流式回复和交互能力，无需配置卡片模板。</div>
              </div>
              <el-switch v-model="draft.adapter_config.aiCardTyping" />
            </div>
          </div>

          <!-- 右栏：事件路由 -->
          <div class="bl-card">
            <div class="bl-card-title">事件路由 <BotRoutingHelp /></div>
            <div class="bl-card-desc">设置收到事件后交给哪个处理器。</div>

            <el-tabs v-model="routeTab" class="bl-subtabs">
              <el-tab-pane name="routes">
                <template #label><span class="bl-subtab-label"><el-icon><Share /></el-icon>路由规则 <el-badge :value="eventBindings.length" :max="99" class="bl-badge" /></span></template>
              </el-tab-pane>
              <el-tab-pane label="插件和命令" name="plugins">
                <template #label><span class="bl-subtab-label"><el-icon><Operation /></el-icon>插件和命令</span></template>
              </el-tab-pane>
              <el-tab-pane label="消息策略" name="policy">
                <template #label><span class="bl-subtab-label"><el-icon><CircleCheck /></el-icon>消息策略</span></template>
              </el-tab-pane>
              <el-tab-pane label="处理器配置" name="pipeline">
                <template #label><span class="bl-subtab-label"><el-icon><Setting /></el-icon>处理器配置</span></template>
              </el-tab-pane>
            </el-tabs>

            <!-- 路由规则（对齐 LangBot EventBindingsEditor）：可编辑事件、条件、目标、备注 -->
            <div v-if="routeTab === 'routes'" class="bl-route">
              <BotRouteRulesPanel
                :rules="eventBindings"
                :events="supportedEvents"
                :event-catalog="eventCatalog"
                :namespaces="eventNamespaces"
                :filter-fields="filterFields"
                :operators="filterOperators"
                :match-stats="routeMatches"
                :conflicts="routeConflicts"
                :targets="processorTargets"
                @update:rules="setRules"
                @remove="removeRule"
                @open-events="eventsVisible = true"
                @check-routes="checkRoutes"
                @open-matches="matchLog"
              />
            </div>

            <!-- 插件和命令（对齐 LangBot 的 BotPluginsPanel + SystemCommandsSheet） -->
            <div v-else-if="routeTab === 'plugins'" class="bl-plugins">
              <BotCommandPanel
                v-model="draft.command_settings"
                :commands="commands"
                :bot-id="current?.id || ''"
                :adapter-label="adapterDisplayName"
                :policy="draft.message_policy"
                :bindings="draft.event_bindings"
                :plugins="draft.message_policy?.plugins?.plugins || []"
                @open-sessions="tab = 'sessions'"
                @changed="emit('changed')"
              />
            </div>

            <!-- 消息策略（对齐 LangBot 的 PolicySettings：五组结构） -->
            <div v-else-if="routeTab === 'policy'" class="bl-policy">
              <BotMessagePolicyPanel
                v-model="draft.message_policy"
                v-model:sensitive-words="draft.sensitive_words"
                :bindings="draft.event_bindings"
                @update:bindings="setPolicyBindings"
              />
            </div>

            <!-- 处理器配置（对齐 LangBot 的流水线配置编辑器） -->
            <div v-else class="bl-pipeline">
              <BotPipelineConfigPanel v-model="draft.pipeline_config" :bot-id="bot.id" />
            </div>
          </div>
        </div>
      </el-tab-pane>

      <!-- 公众号自定义菜单（对齐 LangBot：适配器声明 menu.publish 才显示该页签） -->
      <el-tab-pane v-if="supportsMenu" name="menu">
        <template #label><span class="bl-tab-label"><el-icon><Menu /></el-icon>公众号菜单</span></template>
        <BotWxoaMenuPanel
          v-model="draft.adapter_config.custom_menu"
          :bot-id="current?.id || ''"
          :bot-name="draft.name || ''"
          :supported="supportsMenu"
          @save="save"
        />
      </el-tab-pane>

      <el-tab-pane name="logs">
        <template #label><span class="bl-tab-label"><el-icon><Document /></el-icon>日志</span></template>
        <BotLogPanel :bot-id="current?.id || ''" />
      </el-tab-pane>

      <!-- 检查路由：模拟事件验证命中规则与消息策略（对齐 LangBot dry_run_event_route） -->
      <el-dialog v-model="dryRunVisible" title="检查事件路由" width="640px">
        <div class="bl-route-note">选择事件，查看它会匹配哪条路由、交给哪个处理器。</div>
        <el-alert
          v-if="!current || dirty"
          type="info" :closable="false" show-icon class="bl-dry-run-hint"
          title="请先保存机器人后再检查路由。"
        />
        <div class="bl-dry-run-row">
          <div class="bl-dry-run-field">
            <label class="bl-dry-run-label">事件类型</label>
            <el-select v-model="dryRunEventType" size="small" class="bl-dry-run-select" @change="onDryRunEventChange">
              <el-option-group v-for="g in dryRunEventGroups" :key="g.key" :label="g.label">
                <el-option v-for="e in g.items" :key="e" :label="eventLabel(e)" :value="e">
                  <span>{{ eventLabel(e) }}</span>
                  <span class="bl-rule-raw">{{ e }}</span>
                  <span class="bl-dry-run-event-desc">{{ eventDescription(e) }}</span>
                </el-option>
              </el-option-group>
            </el-select>
          </div>
          <el-button size="small" text @click="dryRunPayloadOpen = !dryRunPayloadOpen">
            {{ dryRunPayloadOpen ? '收起数据' : '测试数据' }}
          </el-button>
        </div>
        <div v-if="dryRunPayloadOpen" class="bl-dry-run-payload">
          <label class="bl-dry-run-label">测试数据（JSON）</label>
          <el-input
            v-model="dryRunPayloadText"
            type="textarea"
            :rows="6"
            placeholder='{"message_text": "hello"}'
          />
          <div class="bl-hint">用于测试消息内容、会话类型等条件。</div>
          <div v-if="dryRunPayloadError" class="bl-dry-run-error">{{ dryRunPayloadError }}</div>
        </div>

        <el-alert
          v-if="dryRunError" type="error" :closable="false" show-icon
          class="bl-dry-run-result" :title="dryRunError"
        />

        <el-alert
          v-if="dryRunResult && !dryRunError"
          :type="dryRunResult.matched ? 'success' : 'warning'"
          :closable="false"
          show-icon
          class="bl-dry-run-result"
        >
          <template #title>
            {{ dryRunResult.matched ? '已命中路由' : '未命中路由' }}
            <el-tag v-if="dryRunResult.failure_code" size="small" effect="plain">
              {{ dryRunResult.failure_code }}
            </el-tag>
          </template>
          <template #default>{{ failureLabel(dryRunResult) }}</template>
        </el-alert>

        <div v-if="dryRunResult" class="bl-dry-run-grid">
          <div class="bl-dry-run-cell">
            <div class="bl-dry-run-cell-label">目标处理器</div>
            <div class="bl-dry-run-cell-value">{{ dryRunTargetLabel }}</div>
          </div>
          <div class="bl-dry-run-cell">
            <div class="bl-dry-run-cell-label">命中规则</div>
            <div class="bl-dry-run-cell-value">{{ dryRunRuleLabel }}</div>
          </div>
        </div>

        <div v-if="dryRunDetails.length" class="bl-dry-run-steps">
          <div class="bl-dry-run-cell-label">诊断步骤</div>
          <ol class="bl-dry-run-list">
            <li v-for="(d, i) in dryRunDetails" :key="`${i}-${d.binding_id || ''}`">{{ diagnosticLabel(d, i) }}</li>
          </ol>
        </div>

        <template #footer>
          <el-button @click="dryRunVisible = false">关闭</el-button>
          <el-button type="primary" :loading="dryRunning" @click="runDryRun">查看匹配结果</el-button>
        </template>
      </el-dialog>

      <!-- 匹配记录：路由状态记录列表（对齐 LangBot 的 matchRecords） -->
      <el-dialog v-model="matchVisible" title="匹配记录" width="620px">
        <div class="bl-route-note">
          查看各规则最近一次匹配结果及近期未匹配事件。记录来自机器人内存日志，重启后清空。
        </div>
        <div class="bl-route-tools bl-match-refresh">
          <el-button size="small" plain :loading="routeStatusLoading" @click="refreshRouteStatuses">
            <el-icon><Refresh /></el-icon>刷新数据
          </el-button>
        </div>
        <el-alert
          v-if="routeStatusError" type="error" :closable="false" show-icon
          class="bl-dry-run-result" :title="routeStatusError"
        />
        <div v-for="record in routeStatuses" :key="record.key" class="bl-match-card">
          <div class="bl-match-head">
            <span class="bl-match-title">{{ eventLabel(record.event_type || record.event_pattern || '*') }}</span>
            <el-tag size="small" effect="plain" :type="routeStatusTag(record.last_status)">
              {{ routeStatusLabel(record.last_status) }}
            </el-tag>
          </div>
          <div class="bl-match-time">{{ formatRouteStatusTime(record.timestamp) }}</div>
          <div class="bl-match-detail">{{ routeStatusDetail(record) }}</div>
          <details class="bl-match-meta">
            <summary>技术信息</summary>
            <pre>{{ JSON.stringify(record, null, 2) }}</pre>
          </details>
        </div>
        <div v-if="!routeStatuses.length" class="bl-route-empty">
          {{ routeStatusLoading ? '加载中...' : '暂无记录' }}
        </div>
        <template #footer><el-button @click="matchVisible = false">关闭</el-button></template>
      </el-dialog>

      <el-tab-pane name="sessions">
        <template #label><span class="bl-tab-label"><el-icon><User /></el-icon>会话监控</span></template>

        <!-- 管理员（LangBot 的管理员在会话监控里设置，本项目存 command_settings.admins） -->
        <div class="bl-session-admins">
          <div class="bl-card-title">管理员</div>
          <div class="bl-card-desc">
            设为「仅管理员」的系统命令只有这里的管理员能用。填聊天用户 id，与命令面板同一份数据。
          </div>
          <el-input
            :model-value="adminText"
            placeholder="输入聊天用户 id 后回车，如 u1001"
            @update:model-value="onAdminsInput"
          />
          <div class="bl-hint">
            {{ admins.length ? `当前有 ${admins.length} 位管理员。` : '还没有设置管理员。' }}
          </div>
        </div>

        <BotSessionMonitorPanel
          :bot-id="current?.id || ''"
          :admins="admins"
          @toggle-admin="onToggleAdmin"
          @configure-route="onConfigureRoute"
        />
      </el-tab-pane>
    </el-tabs>

    <!-- 支持的事件：当前适配器能收到哪些事件（对齐 LangBot 的支持事件对话框） -->
    <BotSupportedEventsDialog
      v-model="eventsVisible"
      :events="supportedEvents"
      :catalog="eventCatalog"
      :namespaces="eventNamespaces"
    />

    <!-- 删除确认（对齐 LangBot BotDetailContent 的专用 Dialog） -->
    <el-dialog v-model="deleteVisible" title="确认删除" width="420px" append-to-body>
      <div class="bl-delete-body">你确定要删除这个机器人吗？</div>
      <template #footer>
        <el-button @click="deleteVisible = false">取消</el-button>
        <el-button type="danger" @click="confirmRemove">确认删除</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  EditPen, Delete, Setting, Document, User, TopRight, Grid, Menu,
  Share, Operation, CircleCheck, Loading, Refresh,
} from '@element-plus/icons-vue';
import {
  updateBotDefinition, dryRunBotRoute, fetchBotRouteMatches, fetchBotEventRouteStatuses,
  deleteBotDefinition, fetchBotEvents,
} from '@shared/api/dashboards.js';
import {
  normalizeRouteStatuses, routeStatusLabel, routeStatusDetail, formatRouteStatusTime,
} from './bot-route-status.js';
import { fetchBotPlugins } from './bot-api.js';
import { normalizePlugins } from './bot-plugin-market.js';
import QrCodeLoginDialog from './QrCodeLoginDialog.vue';
import DynamicCredentialField from '../../components/DynamicCredentialField.vue';
import BotRouteRulesPanel from './BotRouteRulesPanel.vue';
import BotConnectionMode from './BotConnectionMode.vue';
import BotSupportedEventsDialog from './BotSupportedEventsDialog.vue';
import AdapterEventDebugDialog from './AdapterEventDebugDialog.vue';
import BotLogPanel from './BotLogPanel.vue';
import BotSessionMonitorPanel from './BotSessionMonitorPanel.vue';
import BotMessagePolicyPanel from './BotMessagePolicyPanel.vue';
import BotRoutingHelp from './BotRoutingHelp.vue';
import BotLegacyAdapterHelp from './BotLegacyAdapterHelp.vue';
import BotCommandPanel from './BotCommandPanel.vue';
import BotWxoaMenuPanel from './BotWxoaMenuPanel.vue';
import BotPipelineConfigPanel from './BotPipelineConfigPanel.vue';
import { defaultPipelineConfig, normalizePipelineConfig } from './bot-pipeline-config.js';
import { adapterIconUrl } from './adapter-icon.js';
import { findRouteConflicts } from './route-rules.js';
import {
  applyConnectionMode, connectionModeControllerNames, detectConnectionMode, supportedConnectionModes,
} from './connection-mode.js';
import { applyQrCredentials } from './qr-credentials.js';
import { normalizePolicy } from '@shared/utils/message-policy.js';
import { normalizeCommandSettings } from './command-settings.js';
import {
  coerceExtra, defaultFieldValue, fieldDisabledState, fieldVisible, isDisplayField, serializeFieldValue,
} from '@shared/utils/dynamic-form.js';

const props = defineProps({
  /** 当前选中的 bot 视图（由父组件按 ?id= 选中后传入，含脱敏 adapter_config） */
  bot: { type: Object, default: null },
  /** 内置命令清单，由父组件随 fetchBots 一并传入 */
  commands: { type: Array, default: () => [] },
  /** 渠道 manifest（来自 /bot/channels），驱动适配器选择与动态字段 */
  channels: { type: Array, default: () => [] },
  /** 可选处理器目标：[{ id, name }]，路由规则的「交给」用。 */
  targets: { type: Array, default: () => [] },
});
const emit = defineEmits(['changed', 'deleted']);

const tab = ref('config');
const routeTab = ref('routes');
/** 扫码登录弹窗开关 */
const qrOpen = ref(false);
const saving = ref(false);
/** 启用/禁用请求进行中（对齐 LangBot 的 isTogglingEnable / pending 态）。 */
const enablePending = ref(false);
/** 必填校验的行内错误（对齐 LangBot 的 zod 校验提示）。 */
const formErrors = ref({});
/** 删除确认专用弹窗开关。 */
const deleteVisible = ref(false);
const draft = ref(emptyDraft());
const savedSnapshot = ref('');
const dryRunVisible = ref(false);
const dryRunning = ref(false);
const dryRunEventType = ref('message.received');
const dryRunPayloadText = ref('');
const dryRunPayloadOpen = ref(false);
const dryRunPayloadError = ref('');
const dryRunError = ref('');
const dryRunResult = ref(null);
const matchVisible = ref(false);
const routeMatches = ref({});
/** 路由状态记录（对齐 LangBot event-routes/status：内存 trace 聚合，重启清空）。 */
const routeStatuses = ref([]);
const routeStatusLoading = ref(false);
const routeStatusError = ref('');
/** 「支持的事件」弹窗开关。 */
const eventsVisible = ref(false);
/** 机器人管理员（command_settings.admins）：仅管理员命令的使用者。 */
const admins = computed(() => draft.value.command_settings?.admins || []);
const adminText = computed(() => admins.value.join(', '));

/** 管理员名单编辑：与命令面板共用同一份数据。 */
function onAdminsInput(v) {
  const list = String(v || '').split(/[,，\n]/).map((x) => x.trim()).filter(Boolean);
  draft.value.command_settings = { ...draft.value.command_settings, admins: list };
}

/** 事件目录与路由过滤字段目录（后端 GET api/bot/events）。 */
const eventCatalog = ref([]);
const eventNamespaces = ref([]);
const filterFields = ref([]);
const filterOperators = ref([]);

function emptyDraft() {
  // 对齐 LangBot BotForm 的默认值：adapter 为空、enable 为 true、adapter_config 为空对象。
  return {
    name: '', description: '', adapter: '', enable: true,
    adapter_config: {},
    secret: '',
    event_bindings: [],
    // 消息策略用 LangBot 原生三段结构（trigger / safety / output）。
    message_policy: normalizePolicy(null),
    // 命令设置独立于消息策略（LangBot 的 command_settings）。
    command_settings: normalizeCommandSettings(null),
    // 敏感词表按机器人内联（LangBot 用全局词库文件，见 BotMessagePolicyPanel 注释）。
    sensitive_words: [],
    // 流水线配置：会话作用域等（LangBot 的 pipeline config）。
    pipeline_config: defaultPipelineConfig(),
  };
}

const current = computed(() => props.bot);
const eventBindings = computed(() => draft.value.event_bindings || []);
/**
 * 当前适配器支持的事件（来自上游 manifest 的 supported_events）。
 * 没声明时退回本项目默认的「收到消息」——这是唯一被网关真正投递的事件类型。
 */
const supportedEvents = computed(() => {
  const list = activeManifest.value?.supportedEvents;
  return Array.isArray(list) && list.length ? list : ['message.received'];
});
/** 覆盖冲突：靠前且条件更宽松的规则会盖住后面的规则。 */
const routeConflicts = computed(() => findRouteConflicts(eventBindings.value));

/** 事件中文名（通配按 LangBot 口径：* 显示「全部事件」，ns.* 显示原始模式）。 */
function eventLabel(key) {
  if (key === '*') return '全部事件';
  if (key.endsWith('.*')) return key;
  return eventCatalog.value.find((e) => e.key === key)?.label || key;
}

/** 干跑可选的事件：当前适配器支持的具体事件（不含通配）。 */
const dryRunEventGroups = computed(() => {
  const byNs = new Map();
  for (const e of supportedEvents.value) {
    const ns = eventCatalog.value.find((x) => x.key === e)?.namespace || 'custom';
    if (!byNs.has(ns)) byNs.set(ns, []);
    byNs.get(ns).push(e);
  }
  return Array.from(byNs, ([ns, items]) => ({
    key: ns,
    label: eventNamespaces.value.find((n) => n.key === ns)?.label || ns,
    items,
  }));
});
/**
 * 可选处理器目标（LangBot 的 Agent / 聊天）。
 *
 * 取本部署真实注册的处理器（插件市场目录），不再写死单个内置处理器；
 * 目录取不到时退回内置处理器，保证路由规则仍可编辑。
 */
const processorCatalog = ref([]);
const processorTargets = computed(() => {
  const list = props.targets?.length ? props.targets : processorCatalog.value;
  return list.length ? list : [{ id: 'std-achievement', name: '运力达成查询' }];
});

/** 拉取处理器目录（插件市场目录，本部署真实注册的处理器）。 */
async function loadProcessorCatalog() {
  try {
    const r = await fetchBotPlugins('');
    processorCatalog.value = normalizePlugins(r?.plugins).map((p) => ({ id: p.id, name: p.name }));
  } catch {
    // 目录取不到时保留兜底，不影响路由规则编辑。
  }
}
const CATEGORY_ORDER = ['popular', 'china', 'global', 'protocol'];
const CATEGORY_LABELS = { popular: '热门', china: '中国', global: '全球', protocol: '协议', other: '其他' };
/** 旧版适配器单独一组（对齐 LangBot 的「旧版适配器」折叠分组）。 */
const LEGACY_GROUP = { key: 'legacy', label: '旧版适配器' };
const activeManifest = computed(() => props.channels.find(
  (c) => c.type === draft.value.adapter || c.aliases?.includes(draft.value.adapter),
) || null);
/** 当前适配器的显示名（平台事件调试弹窗用）。 */
const adapterDisplayName = computed(() => activeManifest.value?.label || draft.value.adapter || '');
const adapterGroups = computed(() => {
  const buckets = new Map([...CATEGORY_ORDER, 'other'].map((id) => [id, []]));
  const legacy = [];
  // 当前机器人正在用的渠道必须出现在下拉里：即使它已下线（selectable=false），
  // 否则下拉框找不到匹配项，只会显示原始 type，既认不出是哪个平台也切不回去。
  // selectable 的语义是「是否出现在新建选择器」，只约束新建，不约束编辑。
  const currentType = activeManifest.value?.type || draft.value.adapter;
  for (const c of props.channels.filter((x) => x.selectable !== false || x.type === currentType)) {
    if (c.legacy) {
      legacy.push(c);
      continue;
    }
    const cat = CATEGORY_ORDER.find((id) => c.categories?.includes(id)) || 'other';
    buckets.get(cat).push(c);
  }
  const groups = Array.from(buckets, ([id, items]) => ({ key: id, label: CATEGORY_LABELS[id], items }))
    .filter((g) => g.items.length);
  if (legacy.length) groups.push({ ...LEGACY_GROUP, items: legacy });
  return groups;
});
/** 清单里是否有旧版适配器（有才提示旧版与新版的差别）。 */
const hasLegacyAdapters = computed(() => props.channels.some(
  (c) => c.legacy && (c.selectable !== false || c.type === (activeManifest.value?.type || draft.value.adapter)),
));
const configFields = computed(() => (activeManifest.value?.credentialFields || [])
  // clientId/secret/aiCardTyping 走内置槽位，不能再作为动态字段重复渲染。
  .filter((f) => !['clientId', 'secret', 'aiCardTyping'].includes(f.key))
  // 带 loginPlatform 的字段由「扫码登录」卡片独占渲染，不在字段区重复出现。
  .filter((f) => !f.loginPlatform));
/** 条件求值用的值集合：动态字段值 + 内置槽位（LangBot 的 show_if 可引用任一）。 */
const conditionValues = computed(() => ({
  ...(draft.value.adapter_config.extra || {}),
  clientId: draft.value.adapter_config.clientId,
}));
/** 按 show_if 过滤后的动态字段：LangBot 的字段显隐语义。 */
const visibleConfigFields = computed(() => configFields.value
  .filter((f) => fieldVisible(f, conditionValues.value))
  // 接入方式切换后，控制字段由「接入方式」卡片代替展示（LangBot hiddenItemNames）。
  .filter((f) => !hiddenControllerFields.value.includes(f.key)));
/** 接入方式：该适配器支持的两种接法（LangBot getSupportedConnectionModes）。 */
const connectionModes = computed(() => supportedConnectionModes(configFields.value));
/** 当前接入方式（由控制字段的当前值推导）。 */
const connectionMode = computed(() => detectConnectionMode(configFields.value, conditionValues.value));
/** 接入方式切换后要隐藏的控制字段。 */
const hiddenControllerFields = computed(() => connectionModeControllerNames(configFields.value));
const clientIdField = computed(() => (activeManifest.value?.credentialFields || [])
  .find((f) => f.key === 'clientId') || null);
const secretField = computed(() => (activeManifest.value?.credentialFields || [])
  .find((f) => f.key === 'secret') || null);
/** 扫码登录入口字段（LangBot 的 qr-code-login）：label/description + 平台标识。 */
const loginInfo = computed(() => (activeManifest.value?.credentialFields || [])
  .find((f) => f.loginPlatform) || null);
/** 当前适配器是否支持公众号自定义菜单（LangBot：platform_specific_apis 含 menu.publish）。 */
const supportsMenu = computed(() => (
  activeManifest.value?.platformSpecificApis || []
).some((a) => a.action === 'menu.publish'));

/** 后端已接入扫码登录的平台才有弹窗；其余平台仍走「按文档自行创建应用」。 */
const qrLoginSupported = computed(() => !!activeManifest.value?.qrLoginSupported);
const supportsTyping = computed(() => (activeManifest.value?.capabilities || []).includes('stream'));

/** 字段是否被条件禁用（LangBot 的 disable_if）：命中则只读并说明原因。 */
function fieldState(f) {
  return fieldDisabledState(f, conditionValues.value);
}

/** 写回动态字段值。 */
function setExtra(key, value) {
  if (!draft.value.adapter_config.extra) draft.value.adapter_config.extra = {};
  draft.value.adapter_config.extra[key] = value;
}

/**
 * 切换接入方式（LangBot 的 handleConnectionModeChange）。
 *
 * 接入方式不是独立字段：它等价于改写 webhook 地址字段 show_if 指向的控制字段，
 * 之后该控制字段从动态表单里隐藏。
 */
function setConnectionMode(mode) {
  const next = applyConnectionMode(configFields.value, conditionValues.value, mode);
  const extra = draft.value.adapter_config.extra || {};
  for (const [k, v] of Object.entries(next)) {
    if (extra[k] === v) continue;
    const f = configFields.value.find((x) => x.key === k);
    setExtra(k, f ? serializeFieldValue(f, v) : v);
  }
}

/** 动态字段值 → 提交格式（后端统一存字符串；字符串数组按逗号拼接）。 */
function serializeExtraValue(key, value) {
  const f = configFields.value.find((x) => x.key === key);
  return f ? serializeFieldValue(f, value) : String(value ?? '');
}
const dirty = computed(() => JSON.stringify(draft.value) !== savedSnapshot.value);
/** 状态徽标文案（对齐 LangBot bots.enabling/disabling/enableConfirmed/disableConfirmed）。 */
const enableStatusText = computed(() => {
  if (enablePending.value) return draft.value.enable ? '正在启用…' : '正在禁用…';
  return draft.value.enable ? '已启用' : '已禁用';
});
/** 保存按钮：未修改时禁用；仅「未修改的禁用机器人 + 有改动」显示「保存并启用」。 */
const saveLabel = computed(() => (dirty.value && !draft.value.enable ? '保存并启用' : '保存'));

function adapterLabel(a) {
  const m = props.channels.find((c) => c.type === a || c.aliases?.includes(a));
  return m?.label || a || '选择适配器';
}
function adapterNote(a) {
  const m = props.channels.find((c) => c.type === a || c.aliases?.includes(a));
  return m?.description || '配置所选平台适配器。';
}
function adapterDoc(a) {
  const m = props.channels.find((c) => c.type === a || c.aliases?.includes(a));
  return m?.helpLinks?.zh || 'https://langbot.app/docs/zh/usage/platforms/readme';
}
/** 渠道图标（对齐 LangBot 适配器画廊里的图标）。 */
function iconOf(c) {
  return adapterIconUrl(c);
}
/** 渠道支持的能力（text / markdown / card / stream）。 */
function capabilityLabels(a) {
  const m = props.channels.find((c) => c.type === a || c.aliases?.includes(a));
  const labels = { text: '文本', markdown: 'Markdown', card: 'AI 卡片', stream: '流式' };
  return (m?.capabilities || []).map((x) => labels[x] || x).join('、');
}
/** 切换适配器：同步 type，清空旧凭据，按新 manifest 初始化动态字段。 */
function onAdapterChange() {
  const type = draft.value.adapter;
  // LangBot selectAdapter：名称为空时自动填入适配器 label。
  if (!String(draft.value.name || '').trim()) {
    const label = activeManifest.value?.label || adapterLabel(type);
    if (label && label !== '选择适配器') draft.value.name = label;
  }
  draft.value.adapter_config.type = type;
  draft.value.adapter_config.clientId = '';
  draft.value.adapter_config.extra = {};
  draft.value.secret = '';
  const typingField = (activeManifest.value?.credentialFields || []).find((f) => f.key === 'aiCardTyping');
  draft.value.adapter_config.aiCardTyping = supportsTyping.value
    ? (typingField?.default !== false)
    : false;
  for (const f of configFields.value) {
    // 展示型字段不是凭据，不进配置；其余按字段类型取默认值。
    if (isDisplayField(f)) continue;
    draft.value.adapter_config.extra[f.key] = defaultFieldValue(f);
  }
}
function snapshotOf(d) { return JSON.stringify(d); }

/**
 * 后端把 extra 统一存成字符串；前端按 manifest 字段类型还原，
 * 否则布尔开关会把字符串 'false' 当成真值，数字框也拿不到数值。
 */
function coerceExtraValues(raw, manifest) {
  return coerceExtra(raw, manifest?.credentialFields || []);
}

function fillDraft(b) {
  const manifest = props.channels.find((c) => c.type === b.adapter || c.aliases?.includes(b.adapter)) || null;
  draft.value = {
    name: b.name || '',
    description: b.description || '',
    adapter: b.adapter,
    enable: !!b.enable,
    adapter_config: {
      clientId: b.adapter_config?.clientId || '',
      type: b.adapter_config?.type || b.adapter,
      queryTimeout: b.adapter_config?.queryTimeout ?? 60,
      aiCardTyping: !!b.adapter_config?.aiCardTyping,
      extra: coerceExtraValues(b.adapter_config?.extra || {}, manifest),
      // 菜单两种键名都认：后端存 customMenu，LangBot 原键名是 custom_menu。
      custom_menu: b.adapter_config?.customMenu || b.adapter_config?.custom_menu || { buttons: [] },
    },
    secret: b.adapter_config?.hasSecret ? '******' : '',
    event_bindings: JSON.parse(JSON.stringify(b.event_bindings || [])),
    // 后端已按 LangBot 三段结构返回；这里再归一化一次，保证缺块时有中性兜底。
    message_policy: normalizePolicy(b.message_policy),
    command_settings: normalizeCommandSettings(b.command_settings),
    sensitive_words: [...(b.sensitive_words || [])],
    // 流水线配置（会话作用域等），归一化后与后端同口径。
    pipeline_config: normalizePipelineConfig(b.pipeline_config),
  };
  savedSnapshot.value = snapshotOf(draft.value);
}

async function onEnableChange(v) {
  if (!current.value || enablePending.value) return;
  const prev = draft.value.enable;
  draft.value.enable = v;
  enablePending.value = true;
  try {
    const r = await updateBotDefinition(props.bot.id, { enable: v });
    if (r?.ok === false) throw new Error(r.error || '切换启用状态失败');
    savedSnapshot.value = snapshotOf(draft.value);
    emit('changed');
    ElMessage.success(v ? '已启用' : '已禁用');
  } catch (e) {
    draft.value.enable = prev;
    ElMessage.error(e.message || '切换启用状态失败');
  } finally {
    enablePending.value = false;
  }
}

function removeRule(rule) {
  draft.value.event_bindings = draft.value.event_bindings.filter((r) => r.id !== rule.id);
}
/**
 * 路由规则面板回写整表。
 */
function setRules(rules) {
  draft.value.event_bindings = rules.map((r, i) => ({ ...r, order: i }));
}

/**
 * 会话监控里「为此群配置路由」：切到路由规则页并预填一条「会话 ID = 该群」的规则。
 * 对齐 LangBot 的 routeChat 参数（预填 group:<群id> 条件）。
 */
function onConfigureRoute(payload = {}) {
  const chatId = String(payload.groupId || '').trim();
  if (!chatId) return;
  const target = processorTargets.value[0];
  const rule = {
    id: `route-${Date.now()}`,
    event_pattern: 'message.received',
    target_type: 'processor',
    target_uuid: target?.id || '',
    target_name: target?.name || '',
    filters: [{ field: 'chat_id', operator: 'eq', value: chatId }],
    priority: 0,
    enabled: true,
    description: `群 ${chatId}`,
    order: draft.value.event_bindings.length,
  };
  draft.value.event_bindings = [...draft.value.event_bindings, rule];
  routeTab.value = 'routes';
  ElMessage.success(`已为群 ${chatId} 预填一条路由规则，检查后点保存生效。`);
}
/**
 * 消息策略面板回写路由表（只改路由上的策略覆盖，顺序不动）。
 * 覆盖挂在 EventBinding.policy 上，随路由一起保存（对齐 LangBot 的 EventBinding.policy）。
 */
function setPolicyBindings(bindings) {
  draft.value.event_bindings = bindings;
}
function rename() {
  if (!current.value) return;
  ElMessageBox.prompt('机器人名称', '重命名', { inputValue: draft.value.name }).then(({ value }) => {
    if (value && value.trim()) {
      draft.value.name = value.trim();
      formErrors.value = { ...formErrors.value, name: '' };
    }
  }).catch(() => {});
}
function createApp() { window.open(adapterDoc(draft.value.adapter), '_blank'); }

/**
 * 扫码登录成功：按渠道 manifest 回填凭据（与 LangBot 一致——扫码拿到的
 * 令牌 / 地址 / 账号直接写进对应表单字段，secret 类字段同样走既有槽位）。
 */
function onQrLoginSuccess(credentials) {
  const fields = activeManifest.value?.credentialFields || [];
  const { filled, skipped } = applyQrCredentials(draft.value, credentials, fields);
  if (filled.length) ElMessage.success('扫码登录成功，凭据已回填');
  // 上游返回了清单未声明的键：不写进配置，但要让用户看见，否则只能靠猜
  if (skipped.length) {
    ElMessage.warning(`上游返回了 ${skipped.length} 个当前渠道未声明的字段（${skipped.join('、')}），已忽略`);
  }
}

/**
 * 检查路由：打开对话框并准备示例事件数据（对齐 LangBot 的 RouteDryRunDialog）。
 */
function checkRoutes() {
  dryRunResult.value = null;
  dryRunError.value = '';
  dryRunPayloadError.value = '';
  const first = supportedEvents.value[0] || 'message.received';
  dryRunEventType.value = first;
  dryRunPayloadText.value = JSON.stringify(samplePayloadForEvent(first), null, 2);
  dryRunVisible.value = true;
}

/** 切换事件时重置示例载荷与匹配结果（对齐 LangBot RouteDryRunDialog）。 */
function onDryRunEventChange(event) {
  dryRunResult.value = null;
  dryRunError.value = '';
  dryRunPayloadError.value = '';
  dryRunPayloadText.value = JSON.stringify(samplePayloadForEvent(event), null, 2);
}

/** 事件说明（对齐 LangBot bots.eventDescriptions.*）。 */
function eventDescription(key) {
  const fromCatalog = eventCatalog.value.find((e) => e.key === key)?.description;
  if (fromCatalog) return fromCatalog;
  if (key === '*') return '匹配此适配器收到的全部事件。';
  if (key.endsWith('.*')) {
    const ns = key.slice(0, -2);
    const fixed = {
      bot: '匹配机器人入群、退群、禁言和解除禁言等状态事件。',
      feedback: '匹配平台或用户反馈事件。',
      friend: '匹配好友请求、好友添加成功等好友关系事件。',
      group: '匹配群成员变动、群信息更新等群组事件。',
      message: '匹配消息接收、编辑、删除和表态事件。',
      platform: '匹配适配器提供的平台专属事件。',
    };
    return fixed[ns] || `匹配所有${eventNamespaces.value.find((n) => n.key === ns)?.label || ns}事件。`;
  }
  return '自定义或暂未提供说明的事件。';
}

/** 各事件的示例数据（对齐 LangBot samplePayloadForEvent）。 */
function samplePayloadForEvent(eventType) {
  if (eventType === 'message.received') {
    return { message_text: 'Hello', chat_type: 'person', chat_id: 'test-user', user_id: 'test-user' };
  }
  if (eventType === 'group.member_joined') {
    return { group_id: 'test-group', group_name: 'Test Group', user_id: 'test-user', user_name: 'Test User' };
  }
  if (eventType === 'group.member_left') {
    return {
      group_id: 'test-group', group_name: 'Test Group',
      user_id: 'test-user', user_name: 'Test User', is_kicked: false,
    };
  }
  if (eventType === 'platform.specific') return { action: 'test', data: {} };
  return {};
}

/** 解析测试数据；非法时返回 null 并提示。 */
function parseDryRunPayload() {
  dryRunPayloadError.value = '';
  if (!dryRunPayloadText.value.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(dryRunPayloadText.value);
  } catch {
    dryRunPayloadError.value = '请输入合法 JSON。';
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    dryRunPayloadError.value = '载荷必须是 JSON 对象。';
    return null;
  }
  return parsed;
}

async function runDryRun() {
  if (!current.value) return;
  const payload = parseDryRunPayload();
  if (payload === null) return;
  dryRunning.value = true;
  dryRunError.value = '';
  try {
    const r = await dryRunBotRoute(current.value.id, {
      eventType: dryRunEventType.value,
      payload,
      eventBindings: eventBindings.value,
    });
    if (r?.ok === false) throw new Error(r.error || '无法检查路由，请稍后重试。');
    dryRunResult.value = r;
  } catch (e) {
    dryRunError.value = e.message || '无法检查路由，请稍后重试。';
  } finally {
    dryRunning.value = false;
  }
}

/** 诊断步骤明细（对齐 LangBot 的 diagnostic_details）。 */
const dryRunDetails = computed(() => {
  const d = dryRunResult.value?.diagnostic_details;
  return Array.isArray(d) ? d : [];
});

/** 命中/未命中的原因文案（对齐 LangBot bots.routeFailure）。 */
const ROUTE_FAILURE_LABELS = {
  message_policy: '被消息策略拦下：{{rule}}。',
  unknown_filter_field: '条件里用了这个事件没有的字段。',
  binding_disabled: '此路由已禁用。',
  event_pattern_mismatch: '事件与此路由不匹配。',
  filters_mismatch: '示例数据不满足路由条件。',
  lower_priority: '另一条命中路由的优先级更高。',
  route_not_found: '没有路由命中此事件。',
  processor_incompatible: '所选处理器无法处理此事件。',
  processor_not_found: '所选处理器不可用。',
  // 本项目扩展：处理器在本机器人的编排表里被停用。
  // LangBot 的 routeFailure 没有这一项（它的插件默认全启），故用等义说法。
  processor_disabled: '该处理器在本机器人的编排里已停用。',
  runner_failed: '运行器处理事件时失败。',
  delivery_failed: '处理器已完成，但结果投递失败。',
};

/** 失败原因：优先用 LangBot 的固定文案，再追加后端给出的可用字段/说明。 */
function failureLabel(result) {
  const code = result?.failure_code;
  const reason = result?.reason || '';
  let label = '';
  if (code && ROUTE_FAILURE_LABELS[code]) {
    label = ROUTE_FAILURE_LABELS[code].replace('{{rule}}', reason || '消息策略');
  } else {
    label = reason;
  }
  const fields = Array.isArray(result?.available_fields)
    ? result.available_fields.join('、')
    : (result?.available_fields || '');
  return fields ? `${label}可用字段：${fields}` : label;
}

/** 命中的目标处理器名称。 */
const DRY_RUN_TARGET_TYPES = {
  agent: 'Agent',
  processor: 'Agent',
  pipeline: '聊天',
  discard: '丢弃',
  command: '命令',
};
const dryRunTargetLabel = computed(() => {
  const t = dryRunResult.value?.target;
  if (!t) return '无目标';
  if (t.target_type === 'discard') return '丢弃';
  const name = t.target_name || t.target_uuid || '';
  const type = DRY_RUN_TARGET_TYPES[t.target_type] || t.target_type || 'Agent';
  return name ? `${type} · ${name}` : type;
});

/** 命中的规则序号（LangBot 的 dryRunRuleIndex）。 */
const dryRunRuleLabel = computed(() => {
  const r = dryRunResult.value;
  if (!r) return '无命中规则';
  const idx = r.matched_binding_index;
  if (typeof idx === 'number') return `第 ${idx + 1} 条路由`;
  return r.matched_binding_id || '无命中规则';
});

/** 单条诊断步骤的文案（对齐 LangBot diagnosticDetailLabel）。 */
function diagnosticLabel(detail, index) {
  const order = typeof detail.order === 'number' ? detail.order : index;
  const route = `第 ${order + 1} 条路由`;
  if (detail.step === 'group_rules' && detail.bypassed) {
    return '这是已注册的命令，群里不用 @ 也会回复（群响应规则已跳过）。';
  }
  if (detail.step === 'message_policy') return detail.reason || '消息策略拦截';
  if (detail.selected) return `已选择${route}。${detail.reason || ''}`;
  if (detail.matched) return `${route}已命中。${detail.reason || ''}`;
  return `${route}已跳过。${detail.reason || ''}`;
}

/** 打开匹配记录并拉取真实路由状态（对齐 LangBot matchRecords 的刷新口径）。 */
function matchLog() {
  matchVisible.value = true;
  refreshRouteStatuses();
}

/** 拉取路由状态：合并 routes（含未运行骨架）+ stale_routes，按时间倒序，丢弃无状态骨架。 */
async function refreshRouteStatuses() {
  if (!current.value) return;
  routeStatusLoading.value = true;
  routeStatusError.value = '';
  try {
    const r = await fetchBotEventRouteStatuses(current.value.id);
    routeStatuses.value = normalizeRouteStatuses(r);
  } catch (e) {
    routeStatusError.value = '刷新路由状态失败。';
    routeStatuses.value = [];
  } finally {
    routeStatusLoading.value = false;
  }
}

/** 路由状态徽标配色（文案/详情/时间格式化在 bot-route-status.js）。 */
function routeStatusTag(status) {
  return ({ matched: 'success', delivered: 'success', discarded: 'info', failed: 'danger', not_matched: 'warning' })[status] || 'info';
}

/** 选中项或列表刷新后重建草稿：列表与选中态由父组件维护，这里只做展示与编辑。 */
async function reload() {
  if (props.bot) fillDraft(props.bot);
  else draft.value = emptyDraft();
  // 处理器目录跟随刷新（插件市场装了新处理器后，路由规则的目标下拉要跟着变）。
  void loadProcessorCatalog();
  await loadRuntime(true);
}

async function loadRuntime(refreshMatches = false) {
  if (!refreshMatches || !current.value) return;
  try {
    const [matchRes, statusRes] = await Promise.all([
      fetchBotRouteMatches(current.value.id),
      fetchBotEventRouteStatuses(current.value.id),
    ]);
    const merged = { ...(matchRes?.matches || {}) };
    // 近 24h 四类计数来自 event-routes/status 的真实滚动桶（对齐 LangBot counts_24h）。
    for (const route of statusRes?.routes || []) {
      if (!route?.binding_id) continue;
      merged[route.binding_id] = { ...(merged[route.binding_id] || {}), counts_24h: route.counts_24h };
    }
    routeMatches.value = merged;
  } catch { /* 运行数据不可用时保持空，不影响配置编辑 */ }
}

async function save() {
  if (!current.value) return;
  // 必填校验（对齐 LangBot 的 botNameRequired / adapterRequired）。
  formErrors.value = {};
  if (!String(draft.value.name || '').trim()) formErrors.value.name = '机器人名称不能为空';
  if (!String(draft.value.adapter || '').trim()) formErrors.value.adapter = '适配器不能为空';
  if (Object.keys(formErrors.value).length) return;
  saving.value = true;
  try {
    const patch = {
      name: draft.value.name,
      description: draft.value.description,
      enable: true, // 「保存并启用」：无论当前开关状态，保存后立即启用
      adapter: draft.value.adapter,
      adapter_config: {
        ...draft.value.adapter_config,
        type: draft.value.adapter,
        // 公众号自定义菜单（LangBot 的 adapter_config.custom_menu）。
        customMenu: JSON.parse(JSON.stringify(draft.value.adapter_config.custom_menu || { buttons: [] })),
        // 后端按清单白名单归一并还原 secret 占位符，这里统一转字符串提交。
        extra: Object.fromEntries(Object.entries(draft.value.adapter_config.extra || {})
          .map(([k, v]) => [k, serializeExtraValue(k, v)])),
      },
      secret: draft.value.secret,
      aiCardTyping: draft.value.adapter_config.aiCardTyping,
      event_bindings: JSON.parse(JSON.stringify(draft.value.event_bindings)),
      // 消息策略按 LangBot 原生三段结构提交（后端 SaveBotPolicyDto 逐块校验）。
      message_policy: JSON.parse(JSON.stringify(draft.value.message_policy)),
      // 命令设置：前缀、逐条开关、权限与无权限行为（后端逐项归一）。
      command_settings: JSON.parse(JSON.stringify(draft.value.command_settings)),
      sensitive_words: [...(draft.value.sensitive_words || [])],
      // 流水线配置（会话作用域等）。
      pipeline_config: JSON.parse(JSON.stringify(draft.value.pipeline_config || {})),
    };
    const r = await updateBotDefinition(props.bot.id, patch);
    if (r?.ok === false) throw new Error(r.error || '保存失败');
    ElMessage.success('保存成功');
    emit('changed');
    await reload();
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

/**
 * 会话监控里切换某用户的管理员身份（对齐 LangBot 的 toggleAdmin）。
 *
 * 落点是 command_settings.admins（真实生效：bot-policy 的 isAdmin 判定「仅管理员」命令）。
 * 只提交 command_settings 这一个键，避免整包保存覆盖其他未保存的编辑。
 */
async function onToggleAdmin({ userId, add }) {
  if (!current.value || !userId) return;
  const next = add
    ? [...admins.value.filter((id) => id !== userId), userId]
    : admins.value.filter((id) => id !== userId);
  try {
    const r = await updateBotDefinition(current.value.id, {
      command_settings: { ...(draft.value.command_settings || {}), admins: next },
    });
    if (r?.ok === false) throw new Error(r.error || '保存失败');
    draft.value.command_settings = { ...(draft.value.command_settings || {}), admins: next };
    ElMessage.success(add ? '添加成功' : '已移除');
    emit('changed');
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  }
}

/** 打开删除确认弹窗（对齐 LangBot BotDetailContent 的 showDeleteConfirm）。 */
function remove() {
  if (!current.value) return;
  deleteVisible.value = true;
}

async function confirmRemove() {
  if (!current.value) return;
  try {
    const r = await deleteBotDefinition(props.bot.id);
    if (r?.ok === false) throw new Error(r.error || '删除失败');
    deleteVisible.value = false;
    ElMessage.success('删除成功');
    emit('deleted', props.bot.id);
  } catch (e) {
    ElMessage.error(e.message || '删除失败');
  }
}

// 父组件切换选中 bot 时重建草稿；首次挂载同样由 immediate 触发。
watch(() => props.bot, () => { void reload(); }, { immediate: true });

/**
 * 拉取事件目录与路由过滤字段目录（GET api/bot/events）。
 *
 * 事件名/描述/操作符都来自后端单一来源，前端不另维护一份；
 * 取不到时事件下拉退化为原始事件名，不影响其它配置项。
 */
onMounted(async () => {
  try {
    const r = await fetchBotEvents();
    eventCatalog.value = r?.events || [];
    eventNamespaces.value = r?.namespaces || [];
    filterFields.value = r?.filterFields || [];
    filterOperators.value = r?.filterOperators || [];
  } catch {
    /* 目录不可用时保持空：事件选择器仍可显示原始事件名 */
  }
});
</script>

<style scoped>
.bl { display: flex; flex-direction: column; gap: 12px; }
.bl-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 2px; }
.bl-top-left { display: flex; align-items: center; gap: 12px; }
.bl-name { font-size: 18px; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.bl-edit { font-size: 14px; color: var(--el-text-color-secondary); }
.bl-status { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; color: var(--el-text-color-regular); }
.bl-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--el-text-color-placeholder); }
.bl-dot.on { background: var(--el-color-success); }
.bl-top-right { display: flex; gap: 8px; }
.bl-tabs :deep(.el-tabs__header) { margin-bottom: 12px; }
.bl-tab-label, .bl-subtab-label { display: inline-flex; align-items: center; gap: 5px; }
.bl-grid { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 14px; align-items: start; }
.bl-card { border: 1px solid var(--el-border-color-lighter); border-radius: 8px; padding: 18px 20px; background: #fff; }
.bl-card-title { font-size: 15px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.bl-info { color: var(--el-text-color-placeholder); font-size: 14px; }
.bl-card-desc { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 4px; }
.bl-field { margin-top: 18px; }
.bl-label { display: block; font-size: 13px; margin-bottom: 7px; }
.bl-req { color: var(--el-color-danger); }
.bl-field-error { font-size: 12px; color: var(--el-color-danger); margin-left: 8px; }
.bl-row { display: flex; align-items: center; gap: 10px; }
.bl-doc { display: inline-flex; align-items: center; gap: 3px; font-size: 12px; color: var(--el-color-primary); white-space: nowrap; text-decoration: none; }
.bl-adapter-option { display: flex; align-items: center; gap: 8px; }
/**
 * 适配器图标必须显式限宽。
 *
 * 上游下拉里的图标是 20px（h-5 w-5）；这里不写尺寸，img 会按原始像素渲染——
 * 本项目的图标文件最大 1328×1328（wechat.png / line.png），一个选项就能把
 * el-select-dropdown__item 的 34px 行高撑爆，整条下拉变成互相叠压的大图。
 */
.bl-adapter-icon { width: 20px; height: 20px; flex: none; object-fit: contain; }
.bl-adapter-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bl-hint { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 6px; line-height: 1.5; }
.bl-legacy-hint { display: inline-flex; align-items: center; gap: 4px; }
.bl-warn { color: var(--el-color-warning); }
.bl-app-card { display: flex; align-items: center; gap: 12px; margin-top: 16px; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-fill-color-lighter); }
.bl-app-icon { width: 40px; height: 40px; border-radius: 8px; background: #eef2ff; color: #4f6ef7; display: flex; align-items: center; justify-content: center; font-size: 22px; flex: none; }
.bl-app-body { flex: 1; min-width: 0; }
.bl-app-title { font-size: 13px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
.bl-app-desc { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 3px; line-height: 1.5; }
.bl-toggle-card { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 18px; padding: 14px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; }
.bl-toggle-title { font-size: 13px; font-weight: 600; }
.bl-toggle-desc { font-size: 12px; color: var(--el-text-color-secondary); margin-top: 3px; line-height: 1.5; }
.bl-subtabs :deep(.el-tabs__header) { margin-bottom: 10px; }
.bl-badge { margin-left: 2px; }
.bl-route-note { font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.6; }
.bl-log-session { cursor: pointer; font-family: var(--el-font-family-monospace, monospace); font-size: 12px; }
.bl-log-session:hover { color: var(--el-color-primary); text-decoration: underline; }
.bl-log-session-empty { color: var(--el-text-color-placeholder); }
.bl-log-detail { margin: 0; padding: 4px 12px; font-size: 12px; color: var(--el-text-color-regular); white-space: pre-wrap; word-break: break-all; }
.bl-session-timeline { margin-top: 10px; max-height: 420px; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
.bl-session-msg { max-width: 82%; border-radius: 10px; padding: 8px 12px; font-size: 13px; line-height: 1.6; }
.bl-session-msg.mine { align-self: flex-end; background: var(--el-color-primary-light-9); }
.bl-session-msg.theirs { align-self: flex-start; background: var(--el-fill-color-light); }
.bl-session-msg-meta { font-size: 11px; color: var(--el-text-color-secondary); margin-bottom: 4px; }
.bl-session-msg-body { white-space: pre-wrap; word-break: break-word; }
.bl-dry-run-row { display: flex; align-items: flex-end; gap: 8px; margin: 12px 0 8px; }
.bl-dry-run-field { flex: 1; min-width: 0; }
.bl-dry-run-label { display: block; font-size: 13px; margin-bottom: 6px; color: var(--el-text-color-regular); }
.bl-dry-run-select { width: 100%; }
.bl-dry-run-payload { border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); padding: 10px; margin-bottom: 10px; }
.bl-dry-run-error { font-size: 12px; color: var(--el-color-danger); margin-top: 4px; }
.bl-dry-run-result { margin-top: 8px; }
.bl-dry-run-hint { margin-bottom: 10px; }
.bl-dry-run-event-desc { display: block; font-size: 11px; color: var(--el-text-color-secondary); line-height: 1.4; }
.bl-match-refresh { justify-content: flex-end; margin: 8px 0; }
.bl-match-card { border: 1px solid var(--el-border-color-lighter); border-radius: var(--r-md); padding: 10px 12px; margin-bottom: 8px; }
.bl-match-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.bl-match-title { font-size: 13px; font-weight: 600; }
.bl-match-time { font-size: 11px; color: var(--el-text-color-secondary); margin-top: 3px; }
.bl-match-detail { font-size: 12px; color: var(--el-text-color-regular); margin-top: 5px; }
.bl-match-meta { font-size: 11px; color: var(--el-text-color-secondary); margin-top: 6px; }
.bl-match-meta summary { cursor: pointer; }
.bl-match-meta pre { margin: 6px 0 0; padding: 8px; background: var(--el-fill-color-light); border-radius: var(--r-sm); white-space: pre-wrap; word-break: break-all; }
.bl-delete-body { padding: 8px 0; font-size: 14px; }
.bl-dry-run-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 10px; }
.bl-dry-run-cell { background: var(--el-fill-color-light); border-radius: var(--r-md); padding: 8px 10px; }
.bl-dry-run-cell-label { font-size: 12px; color: var(--el-text-color-secondary); }
.bl-dry-run-cell-value { font-size: 13px; font-weight: 600; margin-top: 4px; word-break: break-all; }
.bl-dry-run-steps { margin-top: 12px; }
.bl-dry-run-list { margin: 6px 0 0; padding-left: 20px; font-size: 12px; color: var(--el-text-color-secondary); line-height: 1.8; }
.bl-route-toolbar { display: flex; align-items: center; justify-content: space-between; margin: 10px 0 8px; }
.bl-route-events { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 600; }
.bl-route-tools { display: flex; gap: 4px; }
.bl-rule { display: flex; align-items: center; gap: 8px; padding: 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; margin-bottom: 8px; }
.bl-drag { color: var(--el-text-color-placeholder); cursor: grab; flex: none; }
.bl-rule-idx { width: 18px; text-align: center; color: var(--el-text-color-secondary); font-size: 12px; flex: none; }
.bl-rule-main { flex: 1; min-width: 0; }
.bl-rule-title { font-size: 13px; font-weight: 600; }
.bl-rule-desc { font-size: 12px; color: var(--el-text-color-regular); margin-top: 4px; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.bl-rule-meta { font-size: 11px; color: var(--el-text-color-placeholder); margin-top: 5px; }
.bl-rule-arrow { color: var(--el-text-color-secondary); cursor: pointer; flex: none; }
.bl-rule-del { color: var(--el-text-color-secondary); cursor: pointer; flex: none; }
.bl-add { margin-top: 4px; }
.bl-plugins, .bl-policy { margin-top: 4px; }
.monospace { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.bl-log-tools { display: flex; align-items: center; gap: 10px; margin-bottom: 8px; }
.bl-log-tools .bl-hint { margin-top: 0; }
.bl-dialog-form { margin-top: 12px; }
.bl-dialog-form .el-alert { margin-bottom: 10px; }
</style>
