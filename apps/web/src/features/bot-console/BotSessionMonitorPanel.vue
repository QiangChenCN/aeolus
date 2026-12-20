<template>
  <div class="bsm">
    <div class="bsm-body">
      <!-- 左栏：会话列表（对齐 LangBot 的 md:w-60 窄栏：管理员头 → 筛选 → 列表 → 分页） -->
      <div class="bsm-list">
        <div class="bsm-list-head">
          <button type="button" class="bsm-admins-btn" @click="openAdminsDialog">
            <el-icon><Medal /></el-icon>
            <span>配置管理员<template v-if="localAdmins.length"> ({{ localAdmins.length }})</template></span>
          </button>
          <span class="bsm-total-inline">{{ total }} 个会话</span>
          <!-- 刷新：上游放在机器人详情页的页签栏右侧，本项目面板独立，放左栏头同一行 -->
          <button
            type="button"
            class="bsm-refresh"
            :disabled="loadingSessions"
            aria-label="刷新"
            title="刷新"
            @click="loadSessions"
          >
            <el-icon :class="{ 'is-loading': loadingSessions }"><Refresh /></el-icon>
          </button>
        </div>

        <!-- 筛选区（对齐 LangBot：都在左栏内，用户搜索一行 + 日期两列） -->
        <div class="bsm-filters">
          <div class="bsm-filter-row">
            <input
              v-model="userQuery"
              class="bsm-input"
              type="text"
              placeholder="用户 ID 或名称"
              aria-label="用户 ID 或名称"
              @keyup.enter="applySearch"
            />
            <button type="button" class="bsm-btn" @click="applySearch">搜索</button>
          </div>
          <div class="bsm-filter-grid">
            <input
              v-model="startDate"
              class="bsm-date"
              type="date"
              aria-label="开始日期"
              :max="endDate || undefined"
              @change="resetSessionPage"
            />
            <input
              v-model="endDate"
              class="bsm-date"
              type="date"
              aria-label="结束日期"
              :min="startDate || undefined"
              @change="resetSessionPage"
            />
          </div>
          <!-- 本项目扩展：上游的群过滤只能从会话详情触发，这里额外给精确匹配与活跃状态 -->
          <div class="bsm-filter-row">
            <input
              v-model="launcherQuery"
              class="bsm-input bsm-launcher"
              type="text"
              placeholder="群 ID / Launcher ID"
              aria-label="群 ID / Launcher ID"
              @keyup.enter="applyLauncherFilter"
            />
            <button type="button" class="bsm-btn" @click="applyLauncherFilter">筛选</button>
          </div>
          <select v-model="activeFilter" class="bsm-status" aria-label="活跃状态" @change="resetSessionPage">
            <option value="">全部状态</option>
            <option value="active">活跃</option>
            <option value="inactive">不活跃</option>
          </select>
          <div v-if="groupFilter" class="bsm-filter-chip">
            <el-icon><ChatDotRound /></el-icon>
            <span :title="groupFilter">群 {{ abbreviateId(groupFilter) }}</span>
            <button type="button" aria-label="显示全部会话" title="显示全部会话" @click="applyGroupFilter(null)">×</button>
          </div>
        </div>

        <div class="bsm-list-scroll">
          <div v-if="loadingSessions && !sessions.length" class="bsm-empty">加载会话中...</div>
          <div v-else-if="sessionError" class="bsm-error">
            <el-icon><WarningFilled /></el-icon>
            <span>监控数据加载失败</span>
            <button type="button" @click="loadSessions">重试</button>
          </div>
          <div v-else-if="!sessions.length" class="bsm-empty">暂无会话</div>
          <template v-else>
            <button
              v-for="session in sessions"
              :key="session.session_id"
              type="button"
              class="bsm-session"
              :class="{ active: selected?.session_id === session.session_id }"
              @click="selectSession(session)"
            >
              <span class="bsm-session-line">
                <span class="bsm-session-name">
                  <el-icon class="bsm-session-icon"><component :is="sessionIcon(session)" /></el-icon>
                  <span class="bsm-session-title">{{ sessionTitle(session) }}</span>
                </span>
                <span class="bsm-session-right">
                  <i v-if="session.is_active" class="bsm-dot" title="活跃" />
                  <span>{{ formatRelativeTime(session.last_activity) }}</span>
                </span>
              </span>
              <span class="bsm-session-sub">{{ sessionSubtitle(session) }}</span>
            </button>
          </template>
        </div>

        <!-- 会话列表分页（对齐 LangBot：左右箭头图标按钮 + 页码） -->
        <div class="bsm-pager bsm-pager-list">
          <button
            type="button"
            aria-label="上一步"
            title="上一步"
            :disabled="sessionPage === 0 || loadingSessions"
            @click="sessionPage -= 1"
          ><el-icon><CaretLeft /></el-icon></button>
          <span>{{ sessionPage + 1 }} / {{ sessionPageCount }}</span>
          <button
            type="button"
            aria-label="下一步"
            title="下一步"
            :disabled="sessionPage + 1 >= sessionPageCount || loadingSessions"
            @click="sessionPage += 1"
          ><el-icon><CaretRight /></el-icon></button>
        </div>
      </div>

      <div class="bsm-detail">
        <div v-if="!selected" class="bsm-empty bsm-empty-detail">选择一个会话查看消息</div>
        <template v-else>
          <div class="bsm-detail-head">
            <div class="bsm-detail-info">
              <div class="bsm-detail-title">
                <el-icon class="bsm-detail-icon"><component :is="sessionIcon(selected)" /></el-icon>
                <span class="bsm-detail-name">{{ detailTitle(selected) }}</span>
                <span v-if="selected.is_active" class="bsm-active">
                  <i class="bsm-dot" />活跃
                </span>
                <el-tag v-if="sessionBusy" size="small" type="warning" effect="plain">会话忙</el-tag>
                <span v-if="selectedGroupId && contextScope" class="bsm-scope">{{ contextScope === 'group' ? '群内单一会话' : '群成员独立会话' }}</span>
              </div>
              <dl class="bsm-detail-meta">
                <div v-if="selectedGroupId" class="bsm-detail-row">
                  <dt class="bsm-detail-label">群 ID</dt>
                  <dd class="bsm-detail-value">
                    <span>{{ abbreviateId(selectedGroupId) }}</span>
                    <button type="button" class="bsm-copy" @click="copyText(selectedGroupId)">复制</button>
                    <button
                      type="button"
                      class="bsm-link"
                      title="新建一条路由规则，让这个群使用指定的处理器"
                      @click="configureGroupRoute(selectedGroupId)"
                    >为此群配置路由</button>
                    <button
                      v-if="groupFilter !== selectedGroupId"
                      type="button"
                      class="bsm-link"
                      @click="applyGroupFilter(selectedGroupId)"
                    >同群会话</button>
                  </dd>
                </div>
                <div v-if="selected.user_id" class="bsm-detail-row">
                  <dt class="bsm-detail-label">{{ selectedGroupId ? (isGroupMemberSession(selected.session_id) ? '成员' : '最近发言') : '用户 ID' }}</dt>
                  <dd class="bsm-detail-value">
                    <span v-if="selectedGroupId && selected.user_name">{{ selected.user_name }}</span>
                    <span>{{ abbreviateId(selected.user_id) }}</span>
                    <button type="button" class="bsm-copy" @click="copyText(selected.user_id)">复制</button>
                    <!-- 管理员只能按 person 授予（对齐 LangBot 的 adminLauncherType） -->
                    <button
                      v-if="isPersonSession(selected)"
                      type="button"
                      class="bsm-admin-toggle"
                      :class="{ active: isAdmin(selected) }"
                      :title="isAdmin(selected) ? '移除管理员权限' : '设为管理员'"
                      :disabled="togglingAdmin === selected.session_id"
                      @click="toggleAdmin(selected)"
                    >
                      <el-icon><Medal /></el-icon>
                      <span>管理员</span>
                    </button>
                  </dd>
                </div>
                <div v-if="selected.pipeline_name" class="bsm-detail-row">
                  <dt class="bsm-detail-label">流水线</dt>
                  <dd class="bsm-detail-value">{{ selected.pipeline_name }}</dd>
                </div>
                <div v-if="selected.platform" class="bsm-detail-row">
                  <dt class="bsm-detail-label">平台</dt>
                  <dd class="bsm-detail-value">{{ selected.platform }}</dd>
                </div>
              </dl>
            </div>
            <div class="bsm-detail-actions">
              <!-- 推送链接（对齐 LangBot 的 SessionPushWebhooks：头部按钮 + 弹窗） -->
              <el-button
                v-if="canManage || pushLinkCount > 0"
                class="bsm-push-btn"
                size="small"
                @click="pushLinksVisible = true"
              >
                <el-icon><Promotion /></el-icon>
                {{ pushLinkCount ? `推送链接 · ${pushLinkCount}` : '推送链接' }}
              </el-button>
              <!-- 会话提醒（对齐 LangBot 的 ChatReminders：N 条提醒） -->
              <el-button class="bsm-reminder-btn" size="small" @click="remindersVisible = true">
                <el-icon><AlarmClock /></el-icon>
                {{ reminderCount ? `${reminderCount} 条提醒` : '提醒' }}
              </el-button>
              <el-button class="bsm-reset-btn" size="small" :loading="resetting" @click="resetVisible = true">
                <el-icon><RefreshLeft /></el-icon>重置上下文
              </el-button>
            </div>
          </div>

          <!-- 用户反馈汇总（本项目扩展：LangBot 把反馈内联在助手消息上，这里额外给统计与明细） -->
          <div v-if="sessionFeedback.length" class="bsm-feedback">
            <div class="bsm-feedback-head">
              <span class="bsm-feedback-title">用户反馈</span>
              <span class="bsm-feedback-stat">
                赞 {{ feedbackStats.total_likes }} · 踩 {{ feedbackStats.total_dislikes }}
                <template v-if="feedbackStats.total_feedback">
                  · 满意度 {{ Math.round(feedbackStats.satisfaction_rate * 100) }}%
                </template>
              </span>
            </div>
            <div v-for="fb in sessionFeedback" :key="fb.id" class="bsm-feedback-item">
              <el-tag
                size="small"
                :type="fb.feedback_type === 1 ? 'success' : 'danger'"
                effect="plain"
              >
                {{ feedbackTypeLabel(fb.feedback_type) }}
              </el-tag>
              <span v-if="fb.feedback_content" class="bsm-feedback-content">{{ fb.feedback_content }}</span>
              <span v-if="fb.user_name" class="bsm-feedback-user">{{ fb.user_name }}</span>
              <span class="bsm-feedback-time">{{ formatMessageTime(fb.timestamp) }}</span>
            </div>
          </div>

          <div ref="messageListEl" class="bsm-messages">
            <div v-if="analysisError && !loadingMessages" class="bsm-error">
              <el-icon><WarningFilled /></el-icon>
              <span>工具调用: 监控数据加载失败</span>
              <button type="button" @click="loadMessages">重试</button>
            </div>
            <div v-if="loadingMessages" class="bsm-empty">加载消息中...</div>
            <div v-else-if="messageError" class="bsm-error">
              <el-icon><WarningFilled /></el-icon>
              <span>{{ messageErrorText ? `加载失败：${messageErrorText}` : '加载失败' }}</span>
              <button type="button" @click="loadMessages">重试</button>
            </div>
            <div v-else-if="!timelineItems.length" class="bsm-empty">该会话暂无消息</div>
            <template v-else>
              <template v-for="item in timelineItems" :key="item.id">
                <div v-if="item.type === 'tool'" class="bsm-tool-call">
                  <button
                    type="button"
                    class="bsm-tool-head"
                    :aria-expanded="hasToolDetails(item.toolCall) ? !!expandedTools[item.toolCall.id] : undefined"
                    @click="toggleTool(item.toolCall)"
                  >
                    <el-icon v-if="hasToolDetails(item.toolCall)" class="bsm-tool-caret">
                      <component :is="expandedTools[item.toolCall.id] ? 'CaretBottom' : 'CaretRight'" />
                    </el-icon>
                    <el-icon class="bsm-tool-wrench"><Tools /></el-icon>
                    <span class="bsm-tool-name">{{ item.toolCall.tool_name }}</span>
                    <span class="bsm-tool-source">{{ item.toolCall.tool_source }}</span>
                    <span class="bsm-tool-status" :class="item.toolCall.status === 'success' ? 'ok' : 'bad'">{{ item.toolCall.status }}</span>
                    <span class="bsm-tool-duration">{{ formatDuration(item.toolCall.duration) }}</span>
                  </button>
                  <div v-if="hasToolDetails(item.toolCall) && expandedTools[item.toolCall.id]" class="bsm-tool-details">
                    <div v-if="item.toolCall.arguments">
                      <div class="bsm-tool-detail-label">参数</div>
                      <pre class="bsm-tool-detail-pre">{{ truncateToolDetail(item.toolCall.arguments) }}</pre>
                    </div>
                    <div v-if="item.toolCall.result">
                      <div class="bsm-tool-detail-label">结果</div>
                      <pre class="bsm-tool-detail-pre">{{ truncateToolDetail(item.toolCall.result) }}</pre>
                    </div>
                    <div v-if="item.toolCall.error_message" class="bsm-tool-error">{{ item.toolCall.error_message }}</div>
                  </div>
                  <div v-if="hasToolDetails(item.toolCall)" class="bsm-tool-foot">
                    <span>工具调用 · {{ formatMessageTime(item.toolCall.timestamp) }}</span>
                    <button type="button" class="bsm-tool-toggle" @click="toggleTool(item.toolCall)">
                      {{ expandedTools[item.toolCall.id] ? '隐藏详情' : '查看详情' }}
                    </button>
                  </div>
                </div>
                <div
                  v-else
                  class="bsm-message"
                  :class="[
                    isUserMessage(item.message) ? 'user' : 'assistant',
                    { 'is-error': item.message.status === 'error', discarded: isDiscardedMessage(item.message) },
                  ]"
                >
                  <div class="bsm-message-body">
                    <MessageContentRenderer :content="item.message.message_content" />
                  </div>
                  <!-- 元信息行（对齐 LangBot：角色 · 时间 · 已丢弃/流水线 · error · 执行器 · 反馈） -->
                  <div class="bsm-message-meta">
                    <span>{{ messageRoleLabel(item.message) }}</span>
                    <span class="bsm-message-time">{{ formatMessageTime(item.message.timestamp) }}</span>
                    <span v-if="isDiscardedMessage(item.message)" class="bsm-message-flag discarded">
                      <el-icon><CircleClose /></el-icon>已丢弃
                    </span>
                    <span v-else-if="item.message.pipeline_name" class="bsm-message-flag">
                      <el-icon><Share /></el-icon>{{ item.message.pipeline_name }}
                    </span>
                    <span v-if="item.message.status === 'error'" class="bsm-message-flag error">error</span>
                    <span v-if="item.message.runner_name" class="bsm-message-flag">
                      <el-icon><Cpu /></el-icon>{{ item.message.runner_name }}
                    </span>
                    <!-- 反馈指示（对齐 LangBot：挂在助手消息同一行右侧，hover 显示原文） -->
                    <span
                      v-if="!isUserMessage(item.message) && feedbackMap[item.message.id]"
                      class="bsm-message-feedback"
                      :class="feedbackMap[item.message.id].feedback_type === 1 ? 'like' : 'dislike'"
                    >
                      <el-icon>
                        <component :is="feedbackMap[item.message.id].feedback_type === 1 ? 'CircleCheck' : 'CircleClose'" />
                      </el-icon>
                      {{ feedbackTypeLabel(feedbackMap[item.message.id].feedback_type) }}
                      <span
                        v-if="feedbackMap[item.message.id].feedback_content"
                        class="bsm-feedback-popover"
                      >{{ feedbackMap[item.message.id].feedback_content }}</span>
                    </span>
                  </div>
                </div>
              </template>
            </template>
          </div>

          <div v-if="messagePageCount > 1" class="bsm-pager">
            <button type="button" :disabled="messagePage === 0 || loadingMessages" @click="messagePage -= 1">上一页</button>
            <span>{{ messagePage + 1 }} / {{ messagePageCount }} · {{ messageTotal }}</span>
            <button
              type="button"
              :disabled="messagePage + 1 >= messagePageCount || loadingMessages"
              @click="messagePage += 1"
            >下一页</button>
          </div>
        </template>
      </div>
    </div>

    <!-- 会话提醒（对齐 LangBot 的 ChatReminders 弹窗） -->
    <el-dialog v-model="remindersVisible" title="会话提醒" width="640px">
      <BotSessionReminders
        :bot-id="botId"
        :session-id="selected?.session_id || ''"
      />
    </el-dialog>

    <!-- 推送链接（对齐 LangBot 的 SessionPushWebhooks 弹窗） -->
    <el-dialog v-model="pushLinksVisible" title="推送链接" width="640px">
      <div class="bsm-push-desc">
        让外部系统往这个会话推送消息，兼容飞书群机器人 Webhook。
        <a class="bsm-push-doc" href="https://langbot.app/docs/zh/usage/platforms/push-links" target="_blank" rel="noreferrer">查看文档</a>
      </div>
      <!-- 群成员会话的推送会落到整群，这里明确告知 -->
      <div v-if="isGroupMemberSession(selected?.session_id || '')" class="bsm-push-hint">
        消息会发到整个群，而不是单个成员。
      </div>
      <BotPushWebhookPanel
        :bot-id="botId"
        :session-id="selected?.session_id || ''"
        :can-manage="canManage"
        @changed="loadPushLinkCount"
      />
    </el-dialog>

    <el-dialog v-model="resetVisible" title="重置上下文" width="520px">
      <div class="bsm-reset-note">
        重置后，新消息将从空上下文开始。监控历史会保留，文件和长期记忆不受影响。请等待当前任务结束后再重置。
      </div>
      <!-- 重置范围说明（对齐 LangBot 的 resetScopeMember / resetScopeGroup） -->
      <div v-if="resetScopeNote" class="bsm-reset-note">{{ resetScopeNote }}</div>
      <template #footer>
        <el-button @click="resetVisible = false">取消</el-button>
        <el-button type="primary" :loading="resetting" @click="resetContext">重置上下文</el-button>
      </template>
    </el-dialog>

    <!-- 配置管理员（对齐 LangBot 的 BotAdminsDialog） -->
    <el-dialog v-model="adminsVisible" title="管理员" width="560px">
      <div class="bsm-admins-desc">拥有此机器人命令管理员权限的用户（按用户 ID 识别）</div>
      <div v-if="!localAdmins.length" class="bsm-admins-empty">暂无管理员</div>
      <div v-else class="bsm-admins-list">
        <div v-for="admin in localAdmins" :key="admin" class="bsm-admins-row">
          <span class="bsm-admins-id">{{ admin }}</span>
          <button
            type="button"
            class="bsm-admins-remove"
            title="移除管理员权限"
            :disabled="removingAdmin === admin"
            @click="removeAdmin(admin)"
          >
            移除
          </button>
        </div>
      </div>
      <div class="bsm-admins-add">
        <label class="bsm-detail-label">用户 ID</label>
        <div class="bsm-admins-search">
          <input
            v-model="adminSearch"
            class="bsm-input bsm-admins-query"
            type="text"
            placeholder="用户 ID 或名称"
            aria-label="用户 ID 或名称"
            @keyup.enter="searchAdminCandidates"
          />
          <button type="button" class="bsm-btn" :disabled="adminSearching" @click="searchAdminCandidates">添加管理员</button>
        </div>
        <div v-if="adminSearching" class="bsm-admins-hint">搜索中...</div>
        <div v-else-if="adminSearched && !adminCandidates.length" class="bsm-admins-hint">没有匹配的私聊会话</div>
        <div v-else class="bsm-admins-candidates">
          <button
            v-for="candidate in adminCandidates"
            :key="candidate.session_id"
            type="button"
            class="bsm-admins-candidate"
            :disabled="localAdmins.includes(candidate.user_id)"
            @click="addAdmin(candidate.user_id)"
          >
            <span>{{ candidate.user_name || candidate.user_id }}</span>
            <span class="bsm-admins-candidate-id">{{ abbreviateId(candidate.user_id) }}</span>
          </button>
        </div>
      </div>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
/**
 * 图标映射（LangBot 用 lucide，本项目用 Element Plus，等义替换）：
 * - ShieldCheck/ShieldOff → Medal（身份徽章；管理员状态靠颜色区分）
 * - Users（群） → ChatDotRound（多人群聊）
 * - User（个人） → User
 * - Wrench（工具） → Tools
 * - Workflow（流水线） → Share
 * - Bot（执行器） → Cpu
 * - Ban（已丢弃） → CircleClose
 * - ThumbsUp/ThumbsDown（点赞/点踩） → CircleCheck / CircleClose
 * - RotateCcw（重置） → RefreshLeft
 * - ChevronDown/ChevronRight（展开） → CaretBottom / CaretRight
 */
import {
  AlarmClock, CaretBottom, CaretLeft, CaretRight, ChatDotRound, CircleCheck, CircleClose,
  Cpu, Medal, Promotion, Refresh, RefreshLeft, Share, Tools, User, WarningFilled,
} from '@element-plus/icons-vue';
import {
  fetchBotFeedback, fetchBotReminders, fetchBotSessionsForMonitor, fetchSessionAnalysis,
  fetchSessionMessages, fetchPushWebhooks, resetSessionContext,
} from './bot-api.js';
import {
  MESSAGE_PAGE_SIZE, SESSION_PAGE_SIZE, abbreviateId, adminUserId, buildTimeline,
  feedbackByMessageId, formatDuration, formatMessageTime, formatRelativeTime,
  isDiscardedMessage, isGroupMemberSession, isPersonSession, isSessionAdmin, isUserMessage,
  localDateBoundary, messageRoleLabel,
  normalizeSessions, normalizeSessionMessages, normalizeSessionToolCalls,
  normalizeSessionFeedback, normalizeFeedbackStats, feedbackStatsOf, feedbackTypeLabel,
  sessionGroupId, sessionSubtitle, sessionTitle, truncateToolDetail,
} from './session-monitor.js';
import MessageContentRenderer from './MessageContentRenderer.vue';
import BotPushWebhookPanel from './BotPushWebhookPanel.vue';
import BotSessionReminders from './BotSessionReminders.vue';
import { useAuthStore } from '@shared/stores/auth.js';

const props = defineProps({
  botId: { type: String, default: '' },
  /** 当前 bot 的管理员（command_settings.admins，用户 id 数组）。 */
  admins: { type: Array, default: () => [] },
});
const emit = defineEmits(['toggle-admin', 'configure-route']);

const auth = useAuthStore();
/**
 * 是否可管理推送链接。
 *
 * 对齐 LangBot 的 canManage（工作区 resource.manage 权限）：链接与签名密钥是凭证，
 * 只对管理员可见。当前后端整个机器人控制台都要 admin:bot，所以这里实际恒为 true；
 * 一旦放开只读查看，界面已按上游裁剪好，不会泄露地址与密钥。
 */
const canManage = computed(() => auth.hasPerm('admin:bot'));

const sessions = ref([]);
const total = ref(0);
const sessionPage = ref(0);
const userQuery = ref('');
const appliedUserQuery = ref('');
const launcherQuery = ref('');
const appliedLauncherId = ref('');
const activeFilter = ref('');
const startDate = ref('');
const endDate = ref('');
const groupFilter = ref(null);
const loadingSessions = ref(false);
const sessionError = ref(false);

const selected = ref(null);
const messages = ref([]);
const messageTotal = ref(0);
const messagePage = ref(0);
const toolCalls = ref([]);
const expandedTools = ref({});
const sessionFeedback = ref([]);
const feedbackStats = ref(normalizeFeedbackStats(null));
const sessionBusy = ref(false);
const loadingMessages = ref(false);
const messageError = ref(false);
/** 消息加载失败的真实原因（后端 404/500 的原文），直接显示出来，别再只写「加载失败」。 */
const messageErrorText = ref('');
const analysisError = ref(false);
const resetting = ref(false);
const resetVisible = ref(false);
/** 推送链接弹窗（对齐 LangBot 的 SessionPushWebhooks）。 */
const pushLinksVisible = ref(false);
const pushLinkCount = ref(0);
/** 会话提醒弹窗（对齐 LangBot 的 ChatReminders）。 */
const remindersVisible = ref(false);
const reminderCount = ref(0);
const messageListEl = ref(null);

// 管理员由父组件持久化（command_settings.admins），面板只做乐观显示并 emit 变更。
const localAdmins = ref(props.admins.map(adminUserId));
const togglingAdmin = ref(null);

/* ── 配置管理员对话框（对齐 LangBot 的 BotAdminsDialog） ── */
const adminsVisible = ref(false);
const adminSearch = ref('');
const adminCandidates = ref([]);
const adminSearching = ref(false);
const adminSearched = ref(false);
const removingAdmin = ref('');

let sessionRequestId = 0;
let messageRequestId = 0;

const sessionPageCount = computed(() => Math.max(1, Math.ceil(total.value / SESSION_PAGE_SIZE)));
const messagePageCount = computed(() => Math.max(1, Math.ceil(messageTotal.value / MESSAGE_PAGE_SIZE)));
const timelineItems = computed(() => buildTimeline(messages.value, toolCalls.value));
const selectedGroupId = computed(() => (selected.value ? sessionGroupId(selected.value.session_id) : null));
/**
 * 会话图标：群会话用对话气泡图标，个人会话用用户图标
 * （LangBot 用 lucide 的 Users / User，本项目用 Element Plus 的等义图标）。
 */
function sessionIcon(session) {
  const id = String(session?.session_id || '');
  return sessionGroupId(id) ? ChatDotRound : User;
}
/** 详情头部标题：群会话显示「群聊」，个人会话显示用户名或 ID（对齐 LangBot 的 groupChat / privateChat）。 */
function detailTitle(session) {
  if (!session) return '';
  if (sessionGroupId(session.session_id)) return '群聊';
  return session.user_name || session.user_id || '私聊';
}
/** 反馈挂在哪条助手消息上（对齐 LangBot 的 feedbackByMessageId）。 */
const feedbackMap = computed(() => feedbackByMessageId(messages.value, sessionFeedback.value));
// 无 pipeline 配置接口，按会话 ID 的真实形状推断上下文范围（不伪造后端数据）。
const contextScope = computed(() => {
  if (!selected.value || !selectedGroupId.value) return null;
  return isGroupMemberSession(selected.value.session_id) ? 'member' : 'group';
});

function isAdmin(session) {
  return isSessionAdmin(session, localAdmins.value);
}

/** 重置范围说明（对齐 LangBot 的 resetScopeMember / resetScopeGroup）。 */
const resetScopeNote = computed(() => {
  if (contextScope.value === 'member') {
    return '该聊天为每个群成员保存独立上下文，只会重置这位成员的上下文。';
  }
  if (contextScope.value === 'group') {
    return '该群共享一段上下文，重置会清空整个群的对话，而不只是这位成员。';
  }
  return '';
});

/** 设置/取消管理员：本地乐观更新 + emit 给父组件真实保存。 */
function setAdmin(userId, add) {
  const id = String(userId || '').trim();
  if (!id) return;
  emit('toggle-admin', { userId: id, add });
  localAdmins.value = add
    ? (localAdmins.value.includes(id) ? [...localAdmins.value] : [...localAdmins.value, id])
    : localAdmins.value.filter((x) => x !== id);
  ElMessage.success(add ? '添加成功' : '已移除');
}

/** 对齐 LangBot 的 toggleAdmin：仅 person 会话可切换，emit 给父组件真实保存。 */
function toggleAdmin(session) {
  if (!isPersonSession(session) || togglingAdmin.value) return;
  const userId = String(session.user_id || '').trim()
    || String(session.session_id || '').replace(/^person_/, '');
  if (!userId) return;
  togglingAdmin.value = session.session_id;
  setAdmin(userId, !isAdmin(session));
  togglingAdmin.value = null;
}

/* ── 配置管理员（对齐 LangBot 的 BotAdminsDialog） ── */

function openAdminsDialog() {
  adminsVisible.value = true;
  adminSearch.value = '';
  adminCandidates.value = [];
  adminSearched.value = false;
}

/** 搜索可加为管理员的人：管理员只能按 person 授予，群会话不作为候选。 */
async function searchAdminCandidates() {
  const q = String(adminSearch.value || '').trim();
  adminSearched.value = true;
  if (!q) {
    adminCandidates.value = [];
    return;
  }
  adminSearching.value = true;
  try {
    const r = await fetchBotSessionsForMonitor(props.botId, { limit: 20, userQuery: q });
    if (r?.ok === false) throw new Error(r.error || '搜索失败');
    adminCandidates.value = normalizeSessions(r?.sessions).filter((s) => isPersonSession(s));
  } catch {
    adminCandidates.value = [];
  } finally {
    adminSearching.value = false;
  }
}

function addAdmin(userId) {
  const id = String(userId || '').trim();
  if (!id || localAdmins.value.includes(id)) return;
  setAdmin(id, true);
}

function removeAdmin(userId) {
  const id = String(userId || '').trim();
  if (!id || removingAdmin.value) return;
  removingAdmin.value = id;
  setAdmin(id, false);
  removingAdmin.value = '';
}

function hasToolDetails(call) {
  return Boolean(call?.arguments || call?.result || call?.error_message);
}

function toggleTool(call) {
  if (!hasToolDetails(call)) return;
  expandedTools.value = { ...expandedTools.value, [call.id]: !expandedTools.value[call.id] };
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(String(value || ''));
    ElMessage.success('复制成功');
  } catch {
    ElMessage.error('复制失败');
  }
}

async function loadSessions() {
  if (!props.botId) return;
  const requestId = ++sessionRequestId;
  loadingSessions.value = true;
  sessionError.value = false;
  sessions.value = [];
  try {
    const r = await fetchBotSessionsForMonitor(props.botId, {
      limit: SESSION_PAGE_SIZE,
      offset: sessionPage.value * SESSION_PAGE_SIZE,
      startTime: localDateBoundary(startDate.value, false),
      endTime: localDateBoundary(endDate.value, true),
      userQuery: appliedUserQuery.value || undefined,
      launcherId: groupFilter.value || appliedLauncherId.value || undefined,
      isActive: activeFilter.value === 'active' ? true : activeFilter.value === 'inactive' ? false : undefined,
    });
    if (requestId !== sessionRequestId) return;
    if (r?.ok === false) throw new Error(r.error || '加载会话失败');
    sessions.value = normalizeSessions(r?.sessions);
    total.value = Number(r?.total ?? sessions.value.length);
  } catch {
    if (requestId !== sessionRequestId) return;
    sessions.value = [];
    total.value = 0;
    sessionError.value = true;
  } finally {
    if (requestId === sessionRequestId) loadingSessions.value = false;
  }
}

function resetSessionPage() {
  const wasZero = sessionPage.value === 0;
  sessionPage.value = 0;
  selected.value = null;
  messagePage.value = 0;
  if (wasZero) void loadSessions();
}

function applySearch() {
  appliedUserQuery.value = String(userQuery.value || '').trim();
  resetSessionPage();
}

function applyLauncherFilter() {
  appliedLauncherId.value = String(launcherQuery.value || '').trim();
  resetSessionPage();
}

function applyGroupFilter(groupId) {
  groupFilter.value = groupId;
  resetSessionPage();
}

/**
 * 为此群配置路由（对齐 LangBot 的 routeGroup 链接）：
 * 跳到路由规则页并预填一条「会话 ID = 该群」的规则。
 */
function configureGroupRoute(groupId) {
  const id = String(groupId || '').trim();
  if (!id) return;
  emit('configure-route', { groupId: id });
}

async function loadMessages() {
  if (!props.botId || !selected.value) {
    messages.value = [];
    messageTotal.value = 0;
    toolCalls.value = [];
    sessionFeedback.value = [];
    feedbackStats.value = normalizeFeedbackStats(null);
    sessionBusy.value = false;
    return;
  }
  const sessionId = selected.value.session_id;
  const page = messagePage.value;
  const requestId = ++messageRequestId;
  loadingMessages.value = true;
  messageError.value = false;
  messageErrorText.value = '';
  analysisError.value = false;
  messages.value = [];
  toolCalls.value = [];
  expandedTools.value = {};
  try {
    const r = await fetchSessionMessages(sessionId, MESSAGE_PAGE_SIZE, page * MESSAGE_PAGE_SIZE, props.botId);
    if (requestId !== messageRequestId) return;
    if (r?.ok === false) throw new Error(r.error || '加载消息失败');
    messages.value = normalizeSessionMessages(r?.messages);
    messageTotal.value = Number(r?.total ?? messages.value.length);
    try {
      const a = await fetchSessionAnalysis(
        props.botId,
        sessionId,
        messages.value[0]?.timestamp,
        messages.value[messages.value.length - 1]?.timestamp,
      );
      if (requestId !== messageRequestId) return;
      if (a?.ok === false) throw new Error(a.error || '加载分析失败');
      toolCalls.value = normalizeSessionToolCalls(a?.tool_calls);
      sessionBusy.value = !!a?.busy;
    } catch {
      if (requestId !== messageRequestId) return;
      toolCalls.value = [];
      sessionBusy.value = false;
      analysisError.value = true;
    }
    /**
     * 反馈走独立接口（对齐 LangBot 的 GET /monitoring/feedback?botId=&limit=200）。
     *
     * 会话分析接口不返回反馈记录（反馈存在 bot_feedback 表里），
     * 从那里取只会拿到空数组，反馈区块与消息上的反馈指示就永远不显示。
     */
    try {
      const f = await fetchBotFeedback(props.botId, { sessionId, limit: 200 });
      if (requestId !== messageRequestId) return;
      if (f?.ok === false) throw new Error(f.error || '加载反馈失败');
      sessionFeedback.value = normalizeSessionFeedback(f?.feedback);
      feedbackStats.value = feedbackStatsOf(sessionFeedback.value);
    } catch {
      if (requestId !== messageRequestId) return;
      sessionFeedback.value = [];
      feedbackStats.value = normalizeFeedbackStats(null);
    }
    requestAnimationFrame(() => {
      const el = messageListEl.value;
      if (el) el.scrollTop = el.scrollHeight;
    });
  } catch (e) {
    if (requestId !== messageRequestId) return;
    messages.value = [];
    messageTotal.value = 0;
    toolCalls.value = [];
    // 保留真实原因：后端返回 404/500 时，界面上要能看出是哪个接口、什么原因，
    // 否则「加载失败」四个字会把排障方向带偏（曾经因此错过一个路径变体 404 的缺陷）。
    messageErrorText.value = String(e?.message || e || '');
    messageError.value = true;
  } finally {
    if (requestId === messageRequestId) loadingMessages.value = false;
  }
}

function selectSession(session) {
  selected.value = session;
  messagePage.value = 0;
  void loadMessages();
  void loadPushLinkCount();
  void loadReminderCount();
}

/**
 * 当前会话的推送链接数量（头部按钮的计数徽标）。
 *
 * 只读列表，不在这里创建；创建/编辑都在弹窗里的推送链接面板完成。
 */
async function loadPushLinkCount() {
  if (!props.botId || !selected.value) {
    pushLinkCount.value = 0;
    return;
  }
  try {
    const r = await fetchPushWebhooks(props.botId, selected.value.session_id);
    pushLinkCount.value = Array.isArray(r?.items) ? r.items.length : 0;
  } catch {
    // 拉不到计数不阻塞会话监控；弹窗里会显示真实错误。
    pushLinkCount.value = 0;
  }
}

/** 当前会话的提醒数量（头部按钮的计数徽标）。 */
async function loadReminderCount() {
  if (!props.botId || !selected.value) {
    reminderCount.value = 0;
    return;
  }
  try {
    const r = await fetchBotReminders(props.botId, selected.value.session_id);
    reminderCount.value = Array.isArray(r?.reminders) ? r.reminders.length : 0;
  } catch {
    reminderCount.value = 0;
  }
}

async function resetContext() {
  if (!selected.value || resetting.value) return;
  resetting.value = true;
  try {
    const r = await resetSessionContext(props.botId, selected.value.session_id);
    if (r?.ok === false) throw new Error(r.error || '重置失败');
    ElMessage.success('上下文已重置，新消息将开启新的对话。');
    // 对齐 reference：成功后只 toast + 关闭弹窗，不重新拉取列表。
    resetVisible.value = false;
  } catch (e) {
    ElMessage.error(e.message || '重置失败，请等待当前任务结束后重试。');
  } finally {
    resetting.value = false;
  }
}

watch(sessionPage, () => { void loadSessions(); });
watch(messagePage, () => { void loadMessages(); });
// 父组件真正保存后可能回传新的 admins；以父组件为准，覆盖本地乐观值。
watch(() => props.admins.map(adminUserId).join('|'), (ids) => {
  localAdmins.value = ids ? ids.split('|') : [];
});
watch(() => props.botId, () => {
  selected.value = null;
  sessionPage.value = 0;
  groupFilter.value = null;
  appliedLauncherId.value = null;
  pushLinkCount.value = 0;
  reminderCount.value = 0;
  void loadSessions();
});

onMounted(() => { void loadSessions(); });
</script>

<style scoped>
/*
 * 会话监控（对齐 LangBot BotSessionMonitor 的两栏布局与视觉规格）：
 *   容器 rounded-lg border；左栏 md:w-60（240px）= 管理员头 → 筛选 → 列表 → 分页；
 *   右栏 = 会话头部 → 消息时间线 → 消息分页；消息区 flex-1 填满剩余高度。
 */
.bsm { display: flex; flex-direction: column; min-height: 480px; }
.bsm-body {
  display: grid; grid-template-columns: 240px minmax(0, 1fr);
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px; overflow: hidden;
  height: clamp(420px, 66vh, 680px);
}

/* ── 左栏 ───────────────────────────────────────────── */
.bsm-list { display: flex; flex-direction: column; border-right: 1px solid var(--el-border-color-lighter); min-height: 0; }
.bsm-list-head { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--el-border-color-lighter); flex-shrink: 0; }
.bsm-admins-btn { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; padding: 0; color: var(--el-text-color-regular); font-size: 13px; font-weight: 500; cursor: pointer; }
.bsm-admins-btn:hover { color: var(--el-color-primary); }
.bsm-total-inline { margin-left: auto; font-size: 11px; color: var(--el-text-color-secondary); font-variant-numeric: tabular-nums; }
.bsm-refresh { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border: 0; border-radius: 4px; background: transparent; color: var(--el-text-color-secondary); cursor: pointer; }
.bsm-refresh:hover { background: var(--el-fill-color-light); color: var(--el-text-color-primary); }
.bsm-refresh:disabled { opacity: .5; cursor: not-allowed; }

.bsm-filters { display: flex; flex-direction: column; gap: 6px; padding: 6px; border-bottom: 1px solid var(--el-border-color-lighter); flex-shrink: 0; }
.bsm-filter-row { display: flex; gap: 4px; }
.bsm-filter-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.bsm-input, .bsm-date, .bsm-launcher, .bsm-status {
  height: 28px; min-width: 0; border: 1px solid var(--el-border-color); border-radius: 4px; padding: 0 6px;
  background: var(--el-bg-color); color: var(--el-text-color-primary); font-size: 12px; font-family: inherit;
}
.bsm-input { flex: 1; }
.bsm-launcher { flex: 1; }
.bsm-date { font-size: 10px; }
.bsm-status { width: 100%; }
.bsm-btn { height: 28px; padding: 0 8px; border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-bg-color); color: var(--el-text-color-primary); font-size: 11px; cursor: pointer; flex-shrink: 0; }
.bsm-btn:hover { background: var(--el-fill-color-light); }
.bsm-btn:disabled { opacity: .5; cursor: not-allowed; }
.bsm-filter-chip { display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; background: var(--el-fill-color-light); font-size: 11px; color: var(--el-text-color-secondary); }
.bsm-filter-chip span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-filter-chip button { border: 0; background: transparent; color: inherit; cursor: pointer; font-size: 14px; line-height: 1; }

.bsm-list-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 6px; }
.bsm-session {
  width: 100%; border: 0; border-radius: 6px; background: transparent; padding: 8px 10px;
  text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 2px; margin-bottom: 2px;
}
.bsm-session:hover { background: var(--el-fill-color-light); }
.bsm-session.active { background: var(--el-fill-color); }
.bsm-session-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.bsm-session-name { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.bsm-session-icon { font-size: 14px; color: var(--el-text-color-secondary); flex-shrink: 0; }
.bsm-session-title { font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-session-right { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--el-text-color-placeholder); flex-shrink: 0; font-variant-numeric: tabular-nums; }
.bsm-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--el-color-success); display: inline-block; flex-shrink: 0; }
/* 副标题缩进，与上方图标对齐（LangBot 的 pl-5） */
.bsm-session-sub { font-size: 12px; color: var(--el-text-color-secondary); padding-left: 20px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* ── 右栏：会话头部 ─────────────────────────────────── */
.bsm-detail { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.bsm-detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--el-border-color-lighter); flex-shrink: 0; }
.bsm-detail-info { min-width: 0; flex: 1; }
.bsm-detail-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 14px; font-weight: 500; }
.bsm-detail-icon { font-size: 16px; color: var(--el-text-color-secondary); }
.bsm-detail-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-active { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 400; color: var(--el-color-success); }
.bsm-scope { border: 1px solid var(--el-border-color); border-radius: 10px; padding: 0 8px; font-size: 11px; font-weight: 400; color: var(--el-text-color-secondary); }
/* 元数据用两列网格：标签列按内容宽度，值列占满（LangBot 的 dl grid-cols-[max-content_1fr]） */
.bsm-detail-meta { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: start; gap: 6px 12px; margin: 8px 0 0; font-size: 12px; color: var(--el-text-color-secondary); }
.bsm-detail-row { display: contents; }
.bsm-detail-label { color: var(--el-text-color-placeholder); padding-top: 1px; }
.bsm-detail-value { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; min-width: 0; margin: 0; color: var(--el-text-color-regular); }
.bsm-copy, .bsm-link { border: 0; background: transparent; color: var(--el-color-primary); font-size: 11px; cursor: pointer; padding: 0; }
.bsm-admin-toggle { display: inline-flex; align-items: center; gap: 4px; border: 0; background: transparent; padding: 0; color: var(--el-text-color-secondary); font-size: 11px; cursor: pointer; }
.bsm-admin-toggle:hover, .bsm-admin-toggle.active { color: var(--el-color-primary); }
.bsm-admin-toggle:disabled { opacity: .5; cursor: not-allowed; }
/* 头部右侧操作区（推送链接 + 重置上下文），对齐 LangBot 的头部按钮组 */
.bsm-detail-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.bsm-reset-btn { flex-shrink: 0; }

/* 推送链接弹窗 */
.bsm-push-desc { font-size: 13px; line-height: 1.6; color: var(--el-text-color-regular); }
.bsm-push-doc { color: var(--el-color-primary); text-decoration: underline; text-underline-offset: 3px; margin-left: 4px; }
.bsm-push-hint { margin-top: 8px; padding: 8px 10px; border: 1px solid var(--el-color-warning-light-5); border-radius: 6px; background: var(--el-color-warning-light-9); color: var(--el-color-warning-dark-2); font-size: 12px; }

/* ── 右栏：消息时间线 ───────────────────────────────── */
.bsm-messages { flex: 1; min-height: 0; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
.bsm-message {
  max-width: 768px; border-radius: 16px; padding: 10px 16px; font-size: 14px;
  display: flex; flex-direction: column;
}
.bsm-message.user { align-self: flex-end; background: var(--el-color-primary-light-9); border-bottom-right-radius: 4px; }
.bsm-message.assistant { align-self: flex-start; background: var(--el-fill-color-light); border-bottom-left-radius: 4px; }
.bsm-message.is-error { box-shadow: 0 0 0 1px var(--el-color-danger-light-5); }
.bsm-message.discarded { opacity: .6; }
.bsm-message-body { white-space: pre-wrap; word-break: break-word; font-size: 14px; line-height: 1.6; }
.bsm-message-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 6px; font-size: 11px; color: var(--el-text-color-secondary); }
.bsm-message-time { font-variant-numeric: tabular-nums; }
.bsm-message-flag { display: inline-flex; align-items: center; gap: 2px; opacity: .7; }
.bsm-message-flag.discarded { opacity: 1; color: var(--el-color-danger); }
.bsm-message-flag.error { opacity: 1; color: var(--el-color-danger); }
.bsm-message-feedback { position: relative; margin-left: auto; display: inline-flex; align-items: center; gap: 4px; cursor: default; }
.bsm-message-feedback.like { color: var(--el-color-success); }
.bsm-message-feedback.dislike { color: var(--el-color-danger); }
.bsm-feedback-popover {
  display: none; position: absolute; bottom: 100%; right: 0; margin-bottom: 4px; z-index: 10;
  padding: 6px 10px; border-radius: 8px; border: 1px solid var(--el-border-color);
  background: var(--el-bg-color-overlay); color: var(--el-text-color-primary);
  font-size: 12px; white-space: nowrap; box-shadow: var(--el-box-shadow-light);
}
.bsm-message-feedback:hover .bsm-feedback-popover { display: block; }

/* ── 工具调用卡片（LangBot：max-w-2xl + 徽标底色 + 底部说明行） ── */
.bsm-tool-call {
  align-self: flex-start; max-width: 672px; border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px; border-bottom-left-radius: 4px; background: var(--el-fill-color-lighter);
  padding: 6px 10px; font-size: 12px; color: var(--el-text-color-secondary);
}
.bsm-tool-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; width: 100%; border: 0; background: transparent; padding: 0; color: inherit; font-size: inherit; text-align: left; cursor: pointer; border-radius: 4px; }
.bsm-tool-head:hover { background: var(--el-fill-color-light); }
.bsm-tool-caret, .bsm-tool-wrench { font-size: 14px; color: var(--el-text-color-placeholder); }
.bsm-tool-name { font-size: 13px; font-weight: 500; color: var(--el-text-color-regular); }
.bsm-tool-source { border: 1px solid var(--el-border-color-lighter); border-radius: 4px; padding: 0 6px; font-size: 10px; line-height: 16px; }
.bsm-tool-status { border-radius: 4px; padding: 0 6px; font-size: 10px; font-weight: 500; line-height: 16px; }
.bsm-tool-status.ok { background: var(--el-color-success-light-9); color: var(--el-color-success-dark-2); }
.bsm-tool-status.bad { background: var(--el-color-danger-light-9); color: var(--el-color-danger-dark-2); }
.bsm-tool-duration { font-variant-numeric: tabular-nums; }
.bsm-tool-details { margin-top: 6px; display: flex; flex-direction: column; gap: 6px; }
.bsm-tool-detail-label { font-weight: 600; }
.bsm-tool-detail-pre { margin: 0; padding: 6px; border-radius: 4px; background: var(--el-fill-color-light); white-space: pre-wrap; word-break: break-word; font-size: 11px; font-family: var(--el-font-family-monospace, monospace); }
.bsm-tool-error { color: var(--el-color-danger); white-space: pre-wrap; word-break: break-word; }
.bsm-tool-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; font-size: 11px; color: var(--el-text-color-placeholder); }
.bsm-tool-toggle { border: 0; background: transparent; color: var(--el-color-primary); font-size: 11px; cursor: pointer; padding: 0; }

/* ── 反馈汇总（本项目扩展） ───────────────────────────── */
.bsm-feedback { margin: 0 16px 8px; padding: 10px 12px; border: 1px solid var(--el-border-color-lighter); border-radius: 8px; background: var(--el-bg-color); flex-shrink: 0; }
.bsm-feedback-head { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
.bsm-feedback-title { font-size: 12px; font-weight: 600; color: var(--el-text-color-primary); }
.bsm-feedback-stat { font-size: 11px; color: var(--el-text-color-secondary); }
.bsm-feedback-item { display: flex; align-items: center; gap: 8px; padding: 4px 0; font-size: 12px; color: var(--el-text-color-regular); }
.bsm-feedback-content { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-feedback-user { color: var(--el-text-color-secondary); font-size: 11px; }
.bsm-feedback-time { margin-left: auto; color: var(--el-text-color-placeholder); font-size: 11px; }

/* ── 状态区 ─────────────────────────────────────────── */
.bsm-pager { display: flex; align-items: center; justify-content: center; gap: 10px; padding: 6px; border-top: 1px solid var(--el-border-color-lighter); font-size: 11px; color: var(--el-text-color-secondary); flex-shrink: 0; }
.bsm-pager button { border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-bg-color); padding: 2px 8px; font-size: 11px; cursor: pointer; }
.bsm-pager button:disabled { opacity: .5; cursor: not-allowed; }
.bsm-pager-list { justify-content: space-between; height: 32px; padding: 0 6px; }
.bsm-pager-list button { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 0; background: transparent; color: inherit; }
.bsm-pager-list button:hover:not(:disabled) { background: var(--el-fill-color-light); }
.bsm-pager-list span { font-variant-numeric: tabular-nums; }
.bsm-empty { padding: 48px 12px; text-align: center; color: var(--el-text-color-placeholder); font-size: 13px; }
.bsm-empty-detail { flex: 1; display: flex; align-items: center; justify-content: center; }
/* 错误态用琥珀色（LangBot LoadErrorState 的 bg-amber-500/10 text-amber-600） */
.bsm-error { display: flex; align-items: center; gap: 8px; padding: 12px; color: var(--el-color-warning); font-size: 12px; }
.bsm-error button { border: 1px solid var(--el-border-color); border-radius: 4px; background: var(--el-bg-color); padding: 2px 8px; color: var(--el-text-color-primary); font-size: 11px; cursor: pointer; }

/* ── 管理员对话框 ───────────────────────────────────── */
.bsm-admins-desc { font-size: 13px; color: var(--el-text-color-regular); line-height: 1.6; }
.bsm-admins-empty { padding: 18px 0; text-align: center; color: var(--el-text-color-placeholder); font-size: 13px; }
.bsm-admins-list { border: 1px solid var(--el-border-color-lighter); border-radius: 4px; max-height: 192px; overflow-y: auto; }
.bsm-admins-row { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid var(--el-border-color-lighter); }
.bsm-admins-row:last-child { border-bottom: 0; }
.bsm-admins-id { flex: 1; min-width: 0; font-size: 12px; font-family: var(--el-font-family-monospace, monospace); color: var(--el-text-color-regular); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bsm-admins-remove { border: 0; background: transparent; color: var(--el-color-danger); font-size: 11px; cursor: pointer; padding: 0; }
.bsm-admins-remove:disabled { opacity: .5; cursor: not-allowed; }
.bsm-admins-add { margin-top: 14px; display: flex; flex-direction: column; gap: 6px; }
.bsm-admins-search { display: flex; align-items: center; gap: 8px; }
.bsm-admins-search .bsm-input { flex: 1; }
.bsm-admins-hint { font-size: 12px; color: var(--el-text-color-placeholder); }
.bsm-admins-candidates { display: flex; flex-direction: column; gap: 4px; max-height: 176px; overflow-y: auto; }
.bsm-admins-candidate { display: flex; align-items: center; justify-content: space-between; gap: 8px; border: 1px solid var(--el-border-color-lighter); border-radius: 4px; background: var(--el-bg-color); padding: 5px 8px; color: var(--el-text-color-regular); font-size: 12px; cursor: pointer; text-align: left; }
.bsm-admins-candidate:hover:not(:disabled) { border-color: var(--el-color-primary-light-5); color: var(--el-color-primary); }
.bsm-admins-candidate:disabled { opacity: .5; cursor: not-allowed; }
.bsm-admins-candidate-id { font-family: var(--el-font-family-monospace, monospace); font-size: 11px; color: var(--el-text-color-placeholder); }
.bsm-reset-note { font-size: 13px; line-height: 1.6; color: var(--el-text-color-regular); }
.bsm-reset-note + .bsm-reset-note { margin-top: 8px; color: var(--el-text-color-secondary); }

/* 窄屏：上下堆叠，左栏限高（LangBot 的 md: 断点） */
@media (max-width: 768px) {
  .bsm-body { grid-template-columns: 1fr; height: auto; }
  .bsm-list { border-right: 0; border-bottom: 1px solid var(--el-border-color-lighter); max-height: 192px; }
  .bsm-messages { max-height: 420px; }
}
</style>
