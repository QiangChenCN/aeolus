import { useRoute } from 'vue-router';
import { useTasksStore } from '../stores/tasks.js';
import { useRunsStore } from '../stores/runs.js';
import { useAppStore } from '../stores/app.js';

export function navTo(it) {
  switch (it.kind) {
    case 'home': return '/';
    case 'tasks': return '/tasks';
    case 'history': return '/history';
    case 'standard': return '/standard';
    case 'attendPeriod': return '/attend-period';
    case 'realtimeMonitor': return '/service-quality';
    case 'serviceQuality': return '/service-quality';
    case 'serviceQualityHistory': return '/service-quality-history';
    case 'singleAssessmentHistory': return '/single-assessment-history';
    case 'weatherForecast': return '/weather-forecast';
    case 'delivery': return '/delivery';
    case 'timeout': return '/timeout';
    case 'imContact': return '/im-contact';
    case 'unsatisfied': return '/unsatisfied';
    case 'biDashboard': return '/bi';
    case 'cron': return '/schedules';
    case 'cron-runs': return '/cron-runs';
    case 'assessService': return '/assess/service';
    case 'assessStandard': return '/assess/standard';
    case 'assessPeriod': return '/assess/period';
    case 'assessWeather': return '/assess/weather';
    case 'assessDisplaySites': return '/assess/display-sites';
    case 'assess': return '/assess';
    case 'rbac-users': return '/settings/rbac/users';
    case 'rbac-roles': return '/settings/rbac/roles';
    case 'rbac-data-perm': return '/settings/rbac/data-perm';
    case 'security-policy': return '/settings/security/policy';
    case 'security-sessions': return '/settings/security/sessions';
    case 'security-login-audit': return '/settings/security/login-audit';
    case 'security': return '/settings/security';
    case 'rbac': return '/settings/rbac';
    case 'profile': return '/settings/profile';
    case 'sys-integrations': return '/settings/integrations';
    case 'sys-credentials': return '/settings/credentials';
    case 'sys-sources': return '/settings/sources';
    case 'sys-managers': return '/hr/org';
    case 'riders': return '/riders';
    case 'staff': return '/staff';
    case 'hr-org': return '/hr/org';
    case 'hr-org-positions': return '/hr/positions';
    case 'operationLog': return '/operation-log';
    case 'photoRectify': return '/common-tools/photo-rectify';
    case 'groups': return '/groups';
    case 'aiAssistant': return '/ai';
    case 'aiOfficial': return '/ai-official/';
    case 'botcfg': return '/bot/' + (it.id || 'instances');
    case 'bot-schedules': return '/bot/schedules';
    // 旧 kind 兼容历史深链；新归属：机器人=渠道账号，处理器=业务 Runner
    case 'bot-accounts': case 'bot-bots': return '/bot/bots';
    case 'bot-runners': case 'bot-processors': return '/bot/processors';
    case 'bot-knowledge': return '/bot/knowledge';
    case 'bot-extensions': return '/bot/extensions';
    default: return '/';
  }
}

// route 可由调用方透传：watch 回调里没有 active component instance，
// 直接 useRoute() 会拿到 undefined（读 .meta 即抛错）。渲染期调用不传，仍走 useRoute()。
// 兜底返回空对象：即使将来有新调用点漏传，也只是不高亮，不会让整个侧栏 setup 崩溃。
function resolveRoute(route) {
  if (route) return route;
  return useRoute() || { meta: {}, params: {} };
}

export function navMatch(it, route) {
  const r = resolveRoute(route);
  const kind = r.meta && r.meta.kind;
  const id = r.params.groupId != null ? r.params.groupId : (r.meta && r.meta.id);
  return it.kind === kind && (it.id || '') === (id != null ? id : '');
}

export function navIsActive(it, route) {
  if (it.type === 'parent') {
    return it.children.some((c) => navIsActive(c, route)) || !!(it.kind && navMatch(it, route));
  }
  // 安全设置（侧栏叶子项，位于系统设置下）：三个页签（密码策略 / 在线会话 / 登录审计）命中即高亮
  if (it.kind === 'security') {
    const r = resolveRoute(route);
    const k = r.meta && r.meta.kind;
    return k === 'security' || k === 'security-policy' || k === 'security-sessions' || k === 'security-login-audit';
  }
  // 权限管理（侧栏叶子项）：其下任一 rbac-* 子页命中即高亮
  if (it.kind === 'rbac') {
    const r = resolveRoute(route);
    const k = r.meta && r.meta.kind;
    return typeof k === 'string' && k.startsWith('rbac');
  }
  // 考核设置（侧栏叶子项，位于数据看板下）：其下任一 assess* 子页命中即高亮
  if (it.kind === 'assess') {
    const r = resolveRoute(route);
    const k = r.meta && r.meta.kind;
    return k === 'assess' || k === 'assessService' || k === 'assessStandard' || k === 'assessPeriod' || k === 'assessWeather' || k === 'assessDisplaySites';
  }
  // 三方集成（侧栏叶子项，位于系统设置下，内容标题仍为钉钉集成）：授权 / SSO / DWS 单页命中即高亮
  if (it.kind === 'sys-integrations') {
    const r = resolveRoute(route);
    const k = r.meta && r.meta.kind;
    return k === 'sys-integrations' || k === 'sys-dingtalk' || k === 'sys-wecom';
  }
  // 外部服务凭证（侧栏叶子项）：其下任一子页（风神 / MinIO / 和风天气）命中即高亮
  if (it.kind === 'sys-credentials') {
    const r = resolveRoute(route);
    const k = r.meta && r.meta.kind;
    return k === 'sys-credentials' || k === 'sys-aeolus' || k === 'sys-minio' || k === 'sys-qweather';
  }
  // 个人中心（侧栏叶子项，位于系统设置下）：profile 单页命中即高亮
  if (it.kind === 'profile') {
    const r = resolveRoute(route);
    const k = r.meta && r.meta.kind;
    return k === 'profile';
  }
  return navMatch(it, route);
}

export function navParentOn(it, route) {
  return it.children.some((c) => navIsActive(c, route));
}

export function navBusy(it) {
  const runs = useRunsStore();
  const tasks = useTasksStore();
  const rid = runs.runningTaskId;
  if (!rid) return false;
  if (it.kind !== 'tasks') return false;
  const ids = it.id === 'all'
    ? tasks.tasks.map((t) => t.id)
    : tasks.tasks.filter((t) => t.group === it.id).map((t) => t.id);
  return ids.includes(rid);
}

/**
 * 路由切换时同步侧栏展开状态（主流后台做法：展开状态跟随当前路由）：
 * 命中二级子项或父级自身的一级页面时展开，未命中则收起，避免离开分组后
 * 菜单仍停留在展开态（如从 /bot/manage 回到首页 /，Bot 管理应保持收起）。
 * 只在路由变化时重算，用户手动点箭头的展开/收起在路由未变时得以保留。
 */
export function openActiveAncestors(list, route) {
  const app = useAppStore();
  for (const it of list) {
    if (it.type === 'parent') {
      const childHit = it.children.some((c) => navIsActive(c, route));
      const selfHit = !!(it.kind && navMatch(it, route));
      const shouldOpen = childHit || selfHit;
      // 未展开(undefined/false)与收起(false)归一后再写，避免每次路由切换都落盘
      if (app.navOpen[it.key] !== shouldOpen) {
        app.setNavOpen(it.key, shouldOpen);
      }
      openActiveAncestors(it.children, route);
    }
  }
}
