<template>
  <nav class="side" :class="{ collapsed: !app.sideOpen }">
    <NavNode
      v-for="it in navItems"
      :key="it.key"
      :node="it"
      :depth="0"
      :siblings="topParentKeys"
    />
    <button class="side-collapse" @click="$emit('toggle-nav')" :title="app.sideOpen ? '折叠侧栏' : '展开侧栏'">
      <el-icon v-if="app.sideOpen"><Fold /></el-icon>
      <el-icon v-else><Expand /></el-icon>
    </button>
  </nav>
</template>

<script setup>
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import NavNode from './NavNode.vue';
import { useTasksStore } from '@shared/stores/tasks.js';
import { useAuthStore } from '@shared/stores/auth.js';
import { useRunsStore } from '@shared/stores/runs.js';
import { useAppStore } from '@shared/stores/app.js';
import { openActiveAncestors } from '@shared/utils/nav.js';

const route = useRoute();
const app = useAppStore();
defineEmits(['toggle-nav']);
const tasks = useTasksStore();
const auth = useAuthStore();
const runs = useRunsStore();

// 菜单级可见性：后端 /auth/me 已下发 menus（角色菜单绑定 ∩ 权限码），这里按 key 过滤；
// 节点自带的 perm/perms 再做一次体验层保险，与 v-perm / 路由守卫同口径。
// 父分组由可见子项推导：一个子项都没有就不渲染空分组。
function visible(e) {
  if (!auth.hasMenu(e.key)) return false;
  if (e.perm && !auth.hasPerm(e.perm)) return false;
  if (Array.isArray(e.perms) && e.perms.length && !e.perms.some((p) => auth.hasPerm(p))) return false;
  return true;
}
const vis = (arr) => arr.filter(visible);

const navItems = computed(() => {
  const items = [];
  if (auth.hasMenu('home')) {
    items.push({ type: 'leaf', key: 'home', kind: 'home', id: '', name: '首页', icon: 'HomeFilled' });
  }

  const dashSubs = vis([
    { type: 'leaf', key: 'dash:serviceQuality', kind: 'serviceQuality', id: '', name: '服务质量', icon: 'DataLine' },
    { type: 'leaf', key: 'dash:standard', kind: 'standard', id: '', name: '标准达成', icon: 'Aim' },
    { type: 'leaf', key: 'dash:attendPeriod', kind: 'attendPeriod', id: '', name: '排班出勤', icon: 'Calendar' },
    { type: 'leaf', key: 'dash:timeout', kind: 'timeout', id: '', name: '配送超时', icon: 'Timer' },
    { type: 'leaf', key: 'dash:unsatisfied', kind: 'unsatisfied', id: '', name: '违规处罚', icon: 'Warning' },
    { type: 'leaf', key: 'dash:imContact', kind: 'imContact', id: '', name: 'IM 电联', icon: 'ChatDotRound' },
    { type: 'leaf', key: 'dash:delivery', kind: 'delivery', id: '', name: '运单明细', icon: 'Tickets' },
    { type: 'leaf', key: 'dash:weatherForecast', kind: 'weatherForecast', id: '', name: '天气预报', icon: 'Sunny' },
    { type: 'leaf', key: 'dash:assess', kind: 'assess', id: '', name: '考核设置', icon: 'Trophy', perm: 'config:write' },
  ]);
  if (dashSubs.length) {
    items.push({ type: 'parent', key: 'dash', name: '实时监控', icon: 'DataLine', children: dashSubs });
  }
  // 历史数据：与「实时监控」并列的一级菜单；历史看板只读，按区间回看历史落盘数据。
  const historySubs = vis([
    { type: 'leaf', key: 'history:serviceQuality', kind: 'serviceQualityHistory', id: '', name: '服务质量', icon: 'DataLine' },
    { type: 'leaf', key: 'history:singleAssessment', kind: 'singleAssessmentHistory', id: '', name: '单项考核', icon: 'Aim' },
  ]);
  if (historySubs.length) {
    items.push({ type: 'parent', key: 'history-data', name: '历史数据', icon: 'Clock', children: historySubs });
  }

  if (visible({ key: 'bi', perm: 'bi:view' })) {
    items.push({ type: 'leaf', key: 'bi', kind: 'biDashboard', id: '', name: 'BI 看板', icon: 'DataAnalysis' });
  }

  // 任务中心：单页入口（不再按分组拆分），点击进入全部任务视图
  const workChildren = vis([
    { type: 'leaf', key: 'work:hub', kind: 'tasks', id: 'all', name: '任务中心', icon: 'Grid', count: tasks.tasks.length },
    { type: 'leaf', key: 'work:history', kind: 'history', id: '', name: '运行记录', icon: 'Clock', count: runs.history.length },
    { type: 'leaf', key: 'work:cron-runs', kind: 'cron-runs', id: '', name: '自动任务', icon: 'AlarmClock' },
    { type: 'leaf', key: 'work:cron', kind: 'cron', id: '', name: '定时任务', icon: 'List' },
  ]);
  if (workChildren.length) {
    items.push({ type: 'parent', key: 'work', name: '工作任务', icon: 'List', children: workChildren });
  }

  // Bot 管理一级分组：点击进仪表盘，箭头展开二级菜单。
  // 二级归属按原版纠正：机器人=渠道账号、处理器=业务 Runner、模型配置在扩展下。
  const botSubs = vis([
    { type: 'leaf', key: 'bot:schedules', kind: 'bot-schedules', id: '', name: '定时任务', icon: 'AlarmClock', perm: 'admin:bot' },
    { type: 'leaf', key: 'bot:bots', kind: 'bot-accounts', id: '', name: '机器人', icon: 'Robot', perm: 'admin:bot' },
    { type: 'leaf', key: 'bot:processors', kind: 'bot-runners', id: '', name: '处理器', icon: 'Cpu', perm: 'admin:bot' },
    { type: 'leaf', key: 'bot:knowledge', kind: 'bot-knowledge', id: '', name: '知识库', icon: 'Collection', perm: 'admin:bot' },
    { type: 'leaf', key: 'bot:extensions', kind: 'bot-extensions', id: '', name: '扩展', icon: 'Puzzle', perm: 'admin:bot' },
  ]);
  // 一级节点自带页面，以 bot:manage 可见性为准：历史角色只勾它时仪表盘入口仍在。
  if (visible({ key: 'bot:manage', perm: 'admin:bot' })) {
    items.push({ type: 'parent', key: 'bot', name: 'Bot 管理', icon: 'Robot', kind: 'botcfg', id: 'manage', perm: 'admin:bot', children: botSubs });
  }

  // 人事管理：骑手花名册 + 人员花名册（除骑手）+ 站点配置（业务线/城市/站点归属 + 负责人通知路由）
  // + 岗位设置（人员花名册「岗位」口径；与站点的地理/业务维度分属不同数据域，故独立二级菜单）
  const hrSubs = vis([
    { type: 'leaf', key: 'hr:riders', kind: 'riders', id: '', name: '骑手管理', icon: 'Avatar' },
    { type: 'leaf', key: 'hr:staff', kind: 'staff', id: '', name: '人员管理', icon: 'Postcard' },
    { type: 'leaf', key: 'hr:org', kind: 'hr-org', id: '', name: '站点配置', icon: 'OfficeBuilding' },
    { type: 'leaf', key: 'hr:positions', kind: 'hr-org-positions', id: '', name: '岗位设置', icon: 'Suitcase' },
  ]);
  if (hrSubs.length) {
    items.push({ type: 'parent', key: 'hr', name: '人事管理', icon: 'UserFilled', children: hrSubs });
  }

  // 常用工具：纯本地小工具集合；照片矫正全程在浏览器内处理，原图不上传。
  const toolSubs = vis([
    { type: 'leaf', key: 'tools:photoRectify', kind: 'photoRectify', id: '', name: '照片矫正', icon: 'Camera' },
  ]);
  if (toolSubs.length) {
    items.push({ type: 'parent', key: 'common-tools', name: '常用工具', icon: 'Tools', children: toolSubs });
  }

  // AI 助手：仅保留官方 DSH WebUI 入口（/ai），运行端点需 task:run。
  if (visible({ key: 'aiAssistant', perm: 'task:run' })) {
    items.push({ type: 'leaf', key: 'aiAssistant', kind: 'aiAssistant', id: '', name: 'AI 助手', icon: 'MagicStick' });
  }

  // 系统设置：个人中心对所有登录用户可见（账号信息 + 个人改密），置于分组首位便于快速找到。
  const sysSubs = vis([
    { type: 'leaf', key: 'sys:profile', kind: 'profile', id: '', name: '个人中心', icon: 'User' },
    { type: 'leaf', key: 'sys:integrations', kind: 'sys-integrations', id: '', name: '三方集成', icon: 'ChatDotRound', perms: ['admin:bot', 'admin:sso'] },
    { type: 'leaf', key: 'sys:credentials', kind: 'sys-credentials', id: '', name: '外部凭证', icon: 'Key', perms: ['admin:aeolus', 'admin:minio', 'admin:qweather'] },
    { type: 'leaf', key: 'sys:sources', kind: 'sys-sources', id: '', name: '数据连接器', icon: 'Connection', perm: 'view' },
    { type: 'leaf', key: 'sys:rbac', kind: 'rbac', id: '', name: '权限管理', icon: 'Tools', perms: ['admin:users', 'admin:roles', 'admin:data-perm'] },
    { type: 'leaf', key: 'sys:security', kind: 'security', id: '', name: '安全设置', icon: 'Lock', perm: 'admin:policy' },
    { type: 'leaf', key: 'sys:operationLog', kind: 'operationLog', id: '', name: '操作日志', icon: 'Document', perm: 'admin:roles' },
  ]);
  // 系统设置：纯分组，无一级页面（点击整行只展开/收起子菜单）；旧 /settings 地址仍可直达个人中心
  if (sysSubs.length) {
    items.push({ type: 'parent', key: 'sys', name: '系统设置', icon: 'Setting', children: sysSubs });
  }
  return items;
});

const topParentKeys = computed(() => navItems.value.filter((i) => i.type === 'parent').map((i) => i.key));

// 深链/刷新进入子页时自动展开所属父级（含嵌套层级），只展开不收起
watch(() => route.fullPath, () => openActiveAncestors(navItems.value, route), { immediate: true });
</script>

<style scoped>
/* 侧栏自身承担纵向滚动：展开子菜单后内容超出视口时仍可滚到底部菜单项与折叠按钮 */
.side {
  padding: var(--sp-12) var(--sp-8);
  display: flex; flex-direction: column; gap: 2px;
  height: 100%; min-height: 0;
  overflow-y: auto; overflow-x: hidden;
}
/* 菜单项保持自然高度，避免 flex 收缩把展开的子菜单压扁 */
.side > * { flex-shrink: 0; }
/* 折叠按钮：固定在侧栏右下角，margin-top:auto 把它顶到底部，align-self:flex-end 靠右 */
.side-collapse {
  margin-top: auto;
  align-self: flex-end;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px; height: 32px;
  border: none; border-radius: var(--el-border-radius-base);
  background: transparent; color: var(--el-text-color-regular);
  cursor: pointer;
}
.side-collapse:hover { background: var(--el-fill-color); }
/* 折叠为图标栏：仅显示图标，隐藏文字/计数/箭头，图标居中 */
.side.collapsed :deep(.nv) { justify-content: center; padding-left: 0 !important; padding-right: 0 !important; }
.side.collapsed :deep(.nm),
.side.collapsed :deep(.ct),
.side.collapsed :deep(.nv-arw) { display: none; }
</style>
