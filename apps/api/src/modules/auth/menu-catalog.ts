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
 *
 * 按钮权限项（actions）：挂在叶子菜单下，描述该页面可独立授权的操作按钮。
 *   - key 只在菜单内唯一（前端勾选态用 `菜单key:action.key` 复合标识），不作为后端鉴权依据；
 *   - perm 指向 PERM_CATALOG 中的权限码，勾选后写入角色的 perms[]，
 *     前端 v-perm / 后端 @RequirePerm 仍是唯一安全边界。
 * 这样「页面 → 按钮」在角色弹窗里按层级展示，但底层仍是同一套权限码体系，不引入第二套鉴权。
 */

/** 页面内的按钮权限项：勾选即把 perm 写入角色 perms[] */
export interface MenuAction {
  /** 菜单内唯一标识，如 'view' / 'refresh' / 'auto' */
  key: string;
  title: string;
  /** 指向 PERM_CATALOG 的权限码 */
  perm: string;
  hint?: string;
}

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
  /** 该页面可独立授权的按钮权限项（仅叶子菜单有意义） */
  actions?: MenuAction[];
  children?: MenuNode[];
}

export const MENU_CATALOG: MenuNode[] = [
  { key: 'home', title: '首页', icon: 'HomeFilled', kind: 'home' },
  {
    key: 'dash', title: '实时监控', icon: 'DataLine', children: [
      {
        key: 'dash:serviceQuality', title: '服务质量', icon: 'DataLine', kind: 'serviceQuality',
        actions: [
          { key: 'view', title: '查看看板', perm: 'view', hint: '查看实时/历史看板数据' },
          { key: 'refresh', title: '手动刷新', perm: 'data:refresh', hint: '手动触发一次取数刷新' },
          { key: 'auto', title: '自动刷新设置', perm: 'data:auto-refresh', hint: '开启/关闭自动刷新与间隔设置' },
        ],
      },
      {
        key: 'dash:standard', title: '标准达成', icon: 'Aim', kind: 'standard',
        actions: [
          { key: 'view', title: '查看看板', perm: 'view' },
          { key: 'refresh', title: '手动刷新', perm: 'data:refresh' },
        ],
      },
      {
        key: 'dash:attendPeriod', title: '排班出勤', icon: 'Calendar', kind: 'attendPeriod',
        actions: [
          { key: 'view', title: '查看看板', perm: 'view' },
          { key: 'refresh', title: '手动刷新', perm: 'data:refresh' },
          { key: 'feedback', title: '填写反馈', perm: 'feedback:write', hint: '填写时段未达标原因' },
        ],
      },
      {
        key: 'dash:timeout', title: '配送超时', icon: 'Timer', kind: 'timeout',
        actions: [
          { key: 'view', title: '查看看板', perm: 'view' },
          { key: 'refresh', title: '手动刷新', perm: 'data:refresh' },
        ],
      },
      {
        key: 'dash:unsatisfied', title: '违规处罚', icon: 'Warning', kind: 'unsatisfied',
        actions: [
          { key: 'view', title: '查看看板', perm: 'view' },
          { key: 'refresh', title: '手动刷新', perm: 'data:refresh' },
        ],
      },
      {
        key: 'dash:imContact', title: 'IM 电联', icon: 'ChatDotRound', kind: 'imContact',
        actions: [
          { key: 'view', title: '查看看板', perm: 'view' },
          { key: 'refresh', title: '手动刷新', perm: 'data:refresh' },
          { key: 'config', title: '保存配置', perm: 'config:write' },
        ],
      },
      {
        key: 'dash:delivery', title: '运单明细', icon: 'Tickets', kind: 'delivery',
        actions: [
          { key: 'view', title: '查看看板', perm: 'view' },
          { key: 'refresh', title: '手动刷新', perm: 'data:refresh' },
        ],
      },
      { key: 'dash:weatherForecast', title: '天气预报', icon: 'Sunny', kind: 'weatherForecast', actions: [{ key: 'view', title: '查看看板', perm: 'view' }] },
      { key: 'dash:assess', title: '考核设置', icon: 'Trophy', kind: 'assess', perm: 'config:write', actions: [{ key: 'config', title: '修改考核配置', perm: 'config:write' }] },
    ],
  },
  {
    key: 'history-data', title: '历史数据', icon: 'Clock', children: [
      { key: 'history:serviceQuality', title: '服务质量（历史）', icon: 'DataLine', kind: 'serviceQualityHistory', actions: [{ key: 'view', title: '查看历史数据', perm: 'view' }] },
      { key: 'history:singleAssessment', title: '单项考核', icon: 'Aim', kind: 'singleAssessmentHistory', actions: [{ key: 'view', title: '查看历史数据', perm: 'view' }] },
    ],
  },
  {
    key: 'bi', title: 'BI 看板', icon: 'DataAnalysis', kind: 'biDashboard', perm: 'bi:view',
    actions: [
      { key: 'view', title: '查看 BI', perm: 'bi:view' },
      { key: 'edit', title: '编辑内容', perm: 'bi:edit' },
      { key: 'admin', title: '管理数据源与权限', perm: 'bi:admin' },
    ],
  },
  {
    key: 'work', title: '工作任务', icon: 'List', children: [
      { key: 'work:hub', title: '任务中心', icon: 'Grid', kind: 'tasks', id: 'all', actions: [{ key: 'view', title: '查看任务', perm: 'view' }, { key: 'run', title: '执行任务', perm: 'task:run' }, { key: 'artifacts', title: '查看/下载产物', perm: 'file:read' }] },
      { key: 'work:history', title: '运行记录', icon: 'Clock', kind: 'history', actions: [{ key: 'view', title: '查看记录', perm: 'view' }, { key: 'delete', title: '删除记录', perm: 'task:run' }, { key: 'clear', title: '清空记录', perm: 'task:run' }, { key: 'download', title: '下载运行日志', perm: 'file:read' }] },
      { key: 'work:cron-runs', title: '自动任务', icon: 'AlarmClock', kind: 'cron-runs', actions: [{ key: 'view', title: '查看运行', perm: 'view' }] },
      {
        key: 'work:cron', title: '定时任务', icon: 'List', kind: 'cron',
        actions: [
          { key: 'view', title: '查看任务', perm: 'view' },
          { key: 'write', title: '增删改任务', perm: 'cron:write' },
        ],
      },
    ],
  },
  // Bot 管理作为一级分组，自身即仪表盘页；原版各模块作为二级菜单承载。
  // 归属按原版纠正：机器人=渠道账号、处理器=业务 Runner、模型配置在扩展下。
  // 所有 key 原样保留，历史角色菜单绑定不失效。
  {
    key: 'bot', title: 'Bot 管理', icon: 'Robot', kind: 'botcfg', id: 'manage', perm: 'admin:bot', children: [
      { key: 'bot:manage', title: '仪表盘', kind: 'botcfg', id: 'manage', perm: 'admin:bot', hidden: true },
      { key: 'bot:schedules', title: '定时任务', icon: 'AlarmClock', kind: 'bot-schedules', perm: 'admin:bot' },
      { key: 'bot:bots', title: '机器人', icon: 'Robot', kind: 'bot-accounts', perm: 'admin:bot' },
      { key: 'bot:processors', title: '处理器', icon: 'Cpu', kind: 'bot-runners', perm: 'admin:bot' },
      { key: 'bot:knowledge', title: '知识库', icon: 'Collection', kind: 'bot-knowledge', perm: 'admin:bot' },
      { key: 'bot:extensions', title: '扩展', icon: 'Puzzle', kind: 'bot-extensions', perm: 'admin:bot' },
    ],
  },
  {
    key: 'hr', title: '人事管理', icon: 'UserFilled', children: [
      {
        key: 'hr:riders', title: '骑手管理', icon: 'Avatar', kind: 'riders',
        actions: [
          { key: 'view', title: '查看骑手', perm: 'view' },
          { key: 'write', title: '增删改骑手', perm: 'config:write' },
        ],
      },
      {
        key: 'hr:staff', title: '人员管理', icon: 'Postcard', kind: 'staff',
        actions: [
          { key: 'view', title: '查看人员', perm: 'view' },
          { key: 'write', title: '增删改人员/办理离职', perm: 'config:write' },
        ],
      },
      {
        key: 'hr:org', title: '站点配置', icon: 'OfficeBuilding', kind: 'hr-org',
        actions: [
          { key: 'view', title: '查看站点配置', perm: 'view' },
          { key: 'dataPerm', title: '维护数据权限/组织映射', perm: 'admin:data-perm' },
        ],
      },
      {
        key: 'hr:positions', title: '岗位设置', icon: 'Suitcase', kind: 'hr-org-positions',
        actions: [
          { key: 'view', title: '查看岗位', perm: 'view' },
          { key: 'write', title: '增删改岗位', perm: 'config:write' },
        ],
      },
    ],
  },
  {
    key: 'common-tools', title: '常用工具', icon: 'Tools', children: [
      { key: 'tools:photoRectify', title: '照片矫正', icon: 'Camera', kind: 'photoRectify' },
      {
        key: 'tools:groups', title: '群组', icon: 'Grid', kind: 'groups',
        actions: [
          { key: 'view', title: '检索群组', perm: 'view' },
          { key: 'write', title: '记录/遗忘常用群组', perm: 'groups:write' },
        ],
      },
    ],
  },
  { key: 'aiAssistant', title: 'AI 助手', icon: 'MagicStick', kind: 'aiAssistant', perm: 'task:run' },
  {
    key: 'sys', title: '系统设置', icon: 'Setting', children: [
      { key: 'sys:profile', title: '个人中心', icon: 'User', kind: 'profile' },
      {
        key: 'sys:integrations', title: '三方集成', icon: 'ChatDotRound', kind: 'sys-integrations',
        perms: ['admin:bot', 'admin:sso'],
        actions: [
          { key: 'view', title: '查看集成状态', perm: 'admin:bot' },
          { key: 'manage', title: '授权/升级/保存配置', perm: 'admin:bot' },
          { key: 'sso', title: '钉钉 SSO 配置', perm: 'admin:sso', hint: '开启/停用钉钉单点登录并维护 AppKey/AppSecret' },
        ],
      },
      {
        key: 'sys:credentials', title: '外部凭证', icon: 'Key', kind: 'sys-credentials', perms: ['admin:aeolus', 'admin:minio', 'admin:qweather'],
        actions: [
          { key: 'aeolus', title: '风神凭证', perm: 'admin:aeolus' },
          { key: 'minio', title: 'MinIO 凭证', perm: 'admin:minio' },
          { key: 'qweather', title: '和风天气凭证', perm: 'admin:qweather' },
        ],
      },
      { key: 'sys:sources', title: '数据连接器', icon: 'Connection', kind: 'sys-sources', perm: 'view', actions: [{ key: 'view', title: '查看', perm: 'view' }] },
      { key: 'sys:rbac', title: '权限管理', icon: 'Tools', kind: 'rbac', perms: ['admin:users', 'admin:roles', 'admin:data-perm'] },
      { key: 'sys:rbac-users', title: '权限管理 · 账号', kind: 'rbac-users', perm: 'admin:users', hidden: true, actions: [{ key: 'manage', title: '增删改账号/改密/解绑', perm: 'admin:users' }] },
      // 菜单可见性已并入角色管理弹窗，不再有独立「菜单权限」页签节点
      { key: 'sys:rbac-roles', title: '权限管理 · 角色', kind: 'rbac-roles', perm: 'admin:roles', hidden: true, actions: [{ key: 'manage', title: '增删改角色', perm: 'admin:roles' }] },
      // 数据权限（行级可见范围）：此前只有后端接口、前端无入口，这里补齐页签节点
      { key: 'sys:rbac-data-perm', title: '权限管理 · 数据权限', kind: 'rbac-data-perm', perm: 'admin:data-perm', hidden: true, actions: [{ key: 'manage', title: '维护数据权限规则', perm: 'admin:data-perm' }] },
      // 密码策略从「权限管理」迁到独立的「安全设置」入口：语义属账号安全，且需让仅授予
      // admin:policy 的自定义角色也能看到入口（不再依赖父菜单 admin:users）。
      // 安全设置是合并页（密码策略 / 在线会话 / 登录审计），三个页签共用 admin:policy。
      {
        key: 'sys:security', title: '安全设置', icon: 'Lock', kind: 'security', perm: 'admin:policy',
        actions: [{ key: 'manage', title: '管理密码策略/会话/审计', perm: 'admin:policy', hint: '保存密码策略、强制下线会话、查看登录审计' }],
      },
      { key: 'sys:operationLog', title: '操作日志', icon: 'Document', kind: 'operationLog', perm: 'admin:roles' },
    ],
  },
];

/** 所有可授权节点（叶子）的 key；分组节点不可单独绑定。 */
export const ALL_MENU_KEYS: Set<string> = new Set();
/** 叶子节点索引，供可见性计算按 key 查权限要求。 */
export const MENU_LEAVES: MenuNode[] = [];
/** 全部按钮权限项引用的权限码，供启动自检与下发校验。 */
export const ACTION_PERMS: Set<string> = new Set();

function indexLeaves(nodes: MenuNode[]): void {
  for (const n of nodes) {
    for (const a of n.actions || []) ACTION_PERMS.add(a.perm);
    if (n.children && n.children.length) {
      indexLeaves(n.children);
    } else {
      ALL_MENU_KEYS.add(n.key);
      MENU_LEAVES.push(n);
    }
  }
}
indexLeaves(MENU_CATALOG);
