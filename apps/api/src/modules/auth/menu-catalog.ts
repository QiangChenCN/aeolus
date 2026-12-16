/**
 * 菜单目录：菜单级权限的唯一事实表。
 *
 * 与 permissions.ts（API 权限码目录）正交：
 *   - PERM_CATALOG 管「能不能调接口」，由 @RequirePerm + AccessGuard 裁决，是安全边界；
 *   - 本目录管「看不看得见入口」，只做前端体验层收敛，不参与接口鉴权。
 *
 * 节点只带 kind/id，不存 component 字符串：前端沿用既有的 nav.js 做 kind → path 映射，
 * 避免后端配置与前端路由漂移（后端写了个不存在的组件名会导致运行时白屏/404）。
 *
 * 权限交集规则见 AuthService.visibleMenuKeys：可见 = 角色绑定了该菜单（或为旧角色未配置）
 * 且满足节点上的 perm/perms。这样给角色勾了菜单但没给对应 API 权限时，菜单自动隐藏，
 * 不会出现「点进去全是 403」。
 */

export interface MenuNode {
  /** 稳定标识：角色绑定与路由 meta.menuKey 都用它 */
  key: string;
  title: string;
  icon?: string;
  /** 与前端 nav.js 的 case 对齐 */
  kind?: string;
  id?: string;
  /** 单个权限码：角色无此权限时该菜单隐藏 */
  perm?: string;
  /** 权限码数组，任一满足即可（与 router meta.perms 同口径） */
  perms?: string[];
  /** true = 仅用于路由/页签收敛，不在侧栏独立渲染 */
  hidden?: boolean;
  children?: MenuNode[];
}

export const MENU_CATALOG: MenuNode[] = [
  { key: 'home', title: '首页', icon: 'HomeFilled', kind: 'home' },
  {
    key: 'dash', title: '实时监控', icon: 'DataLine', children: [
      { key: 'dash:serviceQuality', title: '服务质量', icon: 'DataLine', kind: 'serviceQuality' },
      { key: 'dash:standard', title: '标准达成', icon: 'Aim', kind: 'standard' },
      { key: 'dash:attendPeriod', title: '排班出勤', icon: 'Calendar', kind: 'attendPeriod' },
      { key: 'dash:timeout', title: '配送超时', icon: 'Timer', kind: 'timeout' },
      { key: 'dash:unsatisfied', title: '违规处罚', icon: 'Warning', kind: 'unsatisfied' },
      { key: 'dash:imContact', title: 'IM 电联', icon: 'ChatDotRound', kind: 'imContact' },
      { key: 'dash:delivery', title: '运单明细', icon: 'Tickets', kind: 'delivery' },
      { key: 'dash:weatherForecast', title: '天气预报', icon: 'Sunny', kind: 'weatherForecast' },
      { key: 'dash:assess', title: '考核设置', icon: 'Trophy', kind: 'assess', perm: 'config:write' },
    ],
  },
  {
    key: 'history-data', title: '历史数据', icon: 'Clock', children: [
      { key: 'history:serviceQuality', title: '服务质量（历史）', icon: 'DataLine', kind: 'serviceQualityHistory' },
    ],
  },
  { key: 'bi', title: 'BI 看板', icon: 'DataAnalysis', kind: 'biDashboard', perm: 'bi:view' },
  {
    key: 'work', title: '工作任务', icon: 'List', children: [
      { key: 'work:hub', title: '任务中心', icon: 'Grid', kind: 'tasks', id: 'all' },
      { key: 'work:history', title: '运行记录', icon: 'Clock', kind: 'history' },
      { key: 'work:cron-runs', title: '自动任务', icon: 'AlarmClock', kind: 'cron-runs' },
      { key: 'work:cron', title: '定时任务', icon: 'List', kind: 'cron' },
    ],
  },
  {
    key: 'bot', title: 'Bot 管理', icon: 'Robot', children: [
      { key: 'bot:assembly', title: '全局配置', icon: 'Monitor', kind: 'botcfg', id: 'assembly', perm: 'admin:bot' },
      { key: 'bot:credentials', title: '凭证管理', icon: 'Key', kind: 'botcfg', id: 'credentials', perm: 'admin:bot' },
      { key: 'bot:instances', title: '实例管理', icon: 'Cpu', kind: 'botcfg', id: 'instances', perm: 'admin:bot' },
    ],
  },
  {
    key: 'hr', title: '人事管理', icon: 'UserFilled', children: [
      { key: 'hr:riders', title: '骑手管理', icon: 'Avatar', kind: 'riders' },
      { key: 'hr:staff', title: '人员管理', icon: 'Postcard', kind: 'staff' },
      { key: 'hr:org', title: '站点配置', icon: 'OfficeBuilding', kind: 'hr-org' },
      { key: 'hr:positions', title: '岗位设置', icon: 'Suitcase', kind: 'hr-org-positions' },
    ],
  },
  {
    key: 'common-tools', title: '常用工具', icon: 'Tools', children: [
      { key: 'tools:photoRectify', title: '照片矫正', icon: 'Camera', kind: 'photoRectify' },
    ],
  },
  { key: 'aiAssistant', title: 'AI 助手', icon: 'MagicStick', kind: 'aiAssistant', perm: 'task:run' },
  {
    key: 'sys', title: '系统设置', icon: 'Setting', children: [
      { key: 'sys:profile', title: '个人中心', icon: 'User', kind: 'profile' },
      { key: 'sys:integrations', title: '三方集成', icon: 'ChatDotRound', kind: 'sys-integrations', perm: 'admin:bot' },
      { key: 'sys:credentials', title: '外部凭证', icon: 'Key', kind: 'sys-credentials', perms: ['admin:aeolus', 'admin:minio', 'admin:qweather'] },
      { key: 'sys:sources', title: '取数基座', icon: 'Connection', kind: 'sys-sources', perm: 'view' },
      { key: 'sys:rbac', title: '权限管理', icon: 'Tools', kind: 'rbac', perm: 'admin:users' },
      { key: 'sys:rbac-users', title: '权限管理 · 账号', kind: 'rbac-users', perm: 'admin:users', hidden: true },
      { key: 'sys:rbac-roles', title: '权限管理 · 角色', kind: 'rbac-roles', perm: 'admin:roles', hidden: true },
      { key: 'sys:rbac-menus', title: '权限管理 · 菜单', kind: 'rbac-menus', perm: 'admin:roles', hidden: true },
      { key: 'sys:rbac-policy', title: '权限管理 · 策略', kind: 'rbac-policy', perm: 'admin:policy', hidden: true },
      { key: 'sys:operationLog', title: '操作日志', icon: 'Document', kind: 'operationLog', perm: 'admin:roles' },
    ],
  },
];

/** 所有可授权节点（叶子）的 key；分组节点不可单独绑定。 */
export const ALL_MENU_KEYS: Set<string> = new Set();
/** 叶子节点索引，供可见性计算按 key 查权限要求。 */
export const MENU_LEAVES: MenuNode[] = [];

function indexLeaves(nodes: MenuNode[]): void {
  for (const n of nodes) {
    if (n.children && n.children.length) {
      indexLeaves(n.children);
    } else {
      ALL_MENU_KEYS.add(n.key);
      MENU_LEAVES.push(n);
    }
  }
}
indexLeaves(MENU_CATALOG);
