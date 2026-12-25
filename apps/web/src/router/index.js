import { createRouter, createWebHistory } from 'vue-router';
import MainLayout from '../layouts/MainLayout.vue';
import LoginView from '../features/login/LoginView.vue';
import HomeView from '../features/home/HomeView.vue';
import TaskCenterView from '../features/task-center/TaskCenterView.vue';
import HistoryView from '../features/history/HistoryView.vue';
import PresetView from '../features/preset/PresetView.vue';
import CronView from '../features/cron/CronView.vue';
import AutoRunsView from '../features/cron/AutoRunsView.vue';
import StandardView from '../features/standard/StandardView.vue';
import AssessServiceView from '../features/assess-service/AssessServiceView.vue';
import AssessStandardView from '../features/assess-standard/AssessStandardView.vue';
import AssessPeriodView from '../features/assess-period/AssessPeriodView.vue';
import AssessWeatherView from '../features/assess-weather/AssessWeatherView.vue';
import AssessDisplaySitesView from '../features/assess-display-sites/AssessDisplaySitesView.vue';
import AssessView from '../features/assess/AssessView.vue';
import AttendPeriodView from '../features/attend-period/AttendPeriodView.vue';
import AttendRealtimeBoard from '../features/attend-period/AttendRealtimeBoard.vue';
import AttendStationBoard from '../features/attend-period/AttendStationBoard.vue';
import AttendRiderBoard from '../features/attend-period/AttendRiderBoard.vue';
import AttendPeriodBoard from '../features/attend-period/AttendPeriodBoard.vue';
import AttendPreSchedule from '../features/attend-period/AttendPreSchedule.vue';
import OverviewView from '../features/overview/OverviewView.vue';
import ServiceQualityView from '../features/assessment-board/ServiceQualityView.vue';
import ServiceQualityHistoryView from '../features/assessment-board/ServiceQualityHistoryView.vue';
import SingleAssessmentHistoryView from '../features/assessment-board/SingleAssessmentHistoryView.vue';
import WeatherForecastView from '../features/weather-forecast/WeatherForecastView.vue';
import DeliveryTimeoutView from '../features/delivery-timeout/DeliveryTimeoutView.vue';
import DeliveryView from '../features/delivery/DeliveryView.vue';
import ImContactView from '../features/im-contact/ImContactView.vue';
import UnsatisfiedView from '../features/unsatisfied/UnsatisfiedView.vue';
import BiView from '../features/bi/BiView.vue';
import BiDatasourceView from '../features/bi/DatasourceView.vue';
import BiDatasetView from '../features/bi/DatasetView.vue';
import BiQueryView from '../features/bi/QueryView.vue';
import BiChartView from '../features/bi/ChartView.vue';
import BiChartEmbedView from '../features/bi/ChartEmbedView.vue';
import BiDashboardView from '../features/bi/DashboardView.vue';
import BiAlertView from '../features/bi/AlertView.vue';
import BiGovernanceView from '../features/bi/GovernanceView.vue';
import BiOpenApiView from '../features/bi/OpenApiView.vue';
import BiAiView from '../features/bi/AiView.vue';
import BiOpsView from '../features/bi/OpsView.vue';
import GroupsView from '../features/groups/GroupsView.vue';
import UsersView from '../features/users/UsersView.vue';
import RolesView from '../features/roles/RolesView.vue';
import PolicyView from '../features/security/PolicyView.vue';
import SessionsView from '../features/security/SessionsView.vue';
import LoginAuditView from '../features/security/LoginAuditView.vue';
import SettingsTabShell from '../components/settings/SettingsTabShell.vue';
import SourceRegistryView from '../features/source-registry/SourceRegistryView.vue';
import RbacView from '../features/rbac/RbacView.vue';
import DataPermView from '../features/rbac/DataPermView.vue';
import DingtalkSettingsView from '../features/dingtalk-settings/DingtalkSettingsView.vue';
import WecomSettingsView from '../features/wecom-settings/WecomSettingsView.vue';
import AeolusSettingsView from '../features/aeolus-settings/AeolusSettingsView.vue';
import MinioSettingsView from '../features/minio-settings/MinioSettingsView.vue';
import QweatherSettingsView from '../features/qweather-settings/QweatherSettingsView.vue';
import BotRobotView from '../features/bot-robot/BotRobotView.vue';
import BotInstancesView from '../features/bot-instances/BotInstancesView.vue';
import BotAssemblyView from '../features/bot-assembly/BotAssemblyView.vue';
import BotManagementView from './BotManagementView.vue';
import BotSectionView from '../features/bot-console/BotSectionView.vue';
import ProfileInfoView from '../features/profile-info/ProfileInfoView.vue';
import PhotoRectifyView from '../features/photo-rectify/PhotoRectifyView.vue';
import AiOfficialFrameView from '../features/ai-assistant/AiOfficialFrameView.vue';
import RiderManageView from '../features/rider-manage/RiderManageView.vue';
import StaffManageView from '../features/staff-manage/StaffManageView.vue';
import StationConfigView from '../features/hr-org/StationConfigView.vue';
import PositionSettingsView from '../features/hr-org/PositionSettingsView.vue';
import NotFoundView from '../features/not-found/NotFoundView.vue';
import OperationLogView from '../features/operation-log/OperationLogView.vue';
import { useAuthStore } from '@shared/stores/auth.js';

// 单一出口架构：所有受保护页挂在 MainLayout 之下（壳 + 内部 router-view），
// 登录页为顶层独立路由。避免同一组件内出现多个未命名 router-view 导致匹配错乱。
const routes = [
  { path: '/login', name: 'login', component: LoginView, meta: { public: true, title: '登录' } },
  // BI 图表嵌入：独立空白页，不挂 MainLayout；仍受登录与 bi:view 权限约束。
  { path: '/bi/charts/embed', name: 'bi-chart-embed', component: BiChartEmbedView, meta: { title: 'BI 图表嵌入', perm: 'bi:view' } },
  {
    path: '/',
    component: MainLayout,
    children: [
      // 根路径直接渲染首页（首页即根路由 /）
      { path: '', name: 'home', component: HomeView, meta: { title: '首页', kind: 'home' } },
      { path: 'tasks', name: 'tasks-all', component: TaskCenterView, meta: { title: '全部任务', kind: 'tasks', id: 'all' } },
      { path: 'history', name: 'history', component: HistoryView, meta: { title: '运行记录', kind: 'history', id: '' } },
      { path: 'preset', name: 'preset', component: PresetView, meta: { title: '预设' } },
      { path: 'schedules', name: 'schedules', component: CronView, meta: { title: '定时任务', kind: 'cron' } },
      { path: 'cron-runs', name: 'cron-runs', component: AutoRunsView, meta: { title: '自动任务', kind: 'cron-runs' } },
      { path: 'assess', name: 'assess', component: AssessView, redirect: { name: 'assess-service' }, meta: { title: '考核设置', kind: 'assess', perm: 'config:write' },
        children: [
          { path: 'service', name: 'assess-service', component: AssessServiceView, meta: { title: '服务质量设置', kind: 'assessService', id: '' } },
          { path: 'standard', name: 'assess-standard', component: AssessStandardView, meta: { title: '标准达成设置', kind: 'assessStandard', id: '' } },
          { path: 'period', name: 'assess-period', component: AssessPeriodView, meta: { title: '时段设置', kind: 'assessPeriod', id: '' } },
          { path: 'weather', name: 'assess-weather', component: AssessWeatherView, meta: { title: '天气设置', kind: 'assessWeather', id: '' } },
          { path: 'display-sites', name: 'assess-display-sites', component: AssessDisplaySitesView, meta: { title: '展示站点设置', kind: 'assessDisplaySites', perm: 'config:write', id: '' } },
        ] },
      { path: 'standard', name: 'standard', component: StandardView, meta: { title: '标准达成', kind: 'standard', id: '' } },
      // 排班出勤看板：5 个 tab 各自持有子路由与独立组件（深链/前进后退可用）。
      // dataset 与跨 tab 筛选态放在 Pinia store，页面壳按 path 重建也不会重复取数或丢筛选。
      {
        path: 'attend-period',
        name: 'attend-period',
        component: AttendPeriodView,
        redirect: { name: 'attend-tab-realtime' },
        meta: { title: '排班出勤', kind: 'attendPeriod', id: '' },
        children: [
          { path: 'realtime', name: 'attend-tab-realtime', component: AttendRealtimeBoard, meta: { title: '实时看板', kind: 'attendPeriod', id: '' } },
          { path: 'station', name: 'attend-tab-station', component: AttendStationBoard, meta: { title: '站点看板', kind: 'attendPeriod', id: '' } },
          { path: 'rider', name: 'attend-tab-rider', component: AttendRiderBoard, meta: { title: '骑手看板', kind: 'attendPeriod', id: '' } },
          { path: 'period', name: 'attend-tab-period', component: AttendPeriodBoard, meta: { title: '时段看板', kind: 'attendPeriod', id: '' } },
          { path: 'pre-schedule', name: 'attend-tab-pre-schedule', component: AttendPreSchedule, meta: { title: '预排班', kind: 'attendPeriod', id: '' } },
        ],
      },
      { path: 'overview', name: 'overview', component: OverviewView, meta: { title: '总览' } },
      { path: 'service-quality', name: 'service-quality', component: ServiceQualityView, meta: { title: '服务质量', kind: 'serviceQuality', id: '' } },
      { path: 'service-quality-history', name: 'service-quality-history', component: ServiceQualityHistoryView, meta: { title: '服务质量（历史）', kind: 'serviceQualityHistory', id: '' } },
      { path: 'single-assessment-history', name: 'single-assessment-history', component: SingleAssessmentHistoryView, meta: { title: '单项考核', kind: 'singleAssessmentHistory', id: '' } },
      // 旧路径深链兼容：收藏夹/历史链接仍可用，统一落到服务质量看板。
      { path: 'realtime-monitor', redirect: { name: 'service-quality' } },
      { path: 'assessment', redirect: { name: 'service-quality' } },
      { path: 'weather-forecast', name: 'weather-forecast', component: WeatherForecastView, meta: { title: '天气预报', kind: 'weatherForecast', id: '' } },
      { path: 'delivery', name: 'delivery', component: DeliveryView, meta: { title: '运单明细', kind: 'delivery', id: '' } },
      { path: 'timeout', name: 'timeout', component: DeliveryTimeoutView, meta: { title: '配送超时', kind: 'timeout', id: '' } },
      { path: 'im-contact', name: 'im-contact', component: ImContactView, meta: { title: 'IM 电联', kind: 'imContact', id: '' } },
      { path: 'unsatisfied', name: 'unsatisfied', component: UnsatisfiedView, meta: { title: '违规处罚', kind: 'unsatisfied', id: '' } },
      {
        path: 'bi',
        name: 'bi-workbench',
        component: BiView,
        redirect: { name: 'bi-datasources' },
        meta: { title: 'BI 看板', kind: 'biDashboard', id: '', perm: 'bi:view' },
        children: [
          { path: 'datasources', name: 'bi-datasources', component: BiDatasourceView, meta: { title: 'BI 数据源', kind: 'biDashboard', id: '' } },
          { path: 'datasets', name: 'bi-datasets', component: BiDatasetView, meta: { title: 'BI 数据集', kind: 'biDashboard', id: '' } },
          { path: 'query', name: 'bi-query', component: BiQueryView, meta: { title: 'BI 查询', kind: 'biDashboard', id: '' } },
          { path: 'charts', name: 'bi-charts', component: BiChartView, meta: { title: 'BI 图表', kind: 'biDashboard', id: '' } },
          { path: 'dashboards', name: 'bi-dashboards', component: BiDashboardView, meta: { title: 'BI 仪表盘', kind: 'biDashboard', id: '' } },
          { path: 'alerts', name: 'bi-alerts', component: BiAlertView, meta: { title: 'BI 告警调度', kind: 'biDashboard', id: '' } },
          { path: 'governance', name: 'bi-governance', component: BiGovernanceView, meta: { title: 'BI 权限治理', kind: 'biDashboard', id: '' } },
          { path: 'openapi', name: 'bi-openapi', component: BiOpenApiView, meta: { title: 'BI 开放平台', kind: 'biDashboard', id: '' } },
          { path: 'ai', name: 'bi-ai', component: BiAiView, meta: { title: 'BI AI 工作台', kind: 'biDashboard', id: '' } },
          { path: 'ops', name: 'bi-ops', component: BiOpsView, meta: { title: 'BI 运维中心', kind: 'biDashboard', id: '' } },
        ],
      },
      { path: 'operation-log', name: 'operation-log', component: OperationLogView, meta: { title: '操作日志', kind: 'operationLog', id: '', perm: 'admin:roles' } },
      // 常用工具：照片矫正（纯前端处理，原图不离开设备）
      { path: 'common-tools/photo-rectify', name: 'photo-rectify', component: PhotoRectifyView, meta: { title: '照片矫正', kind: 'photoRectify', id: '' } },
      // AI 助手：Vue 页内嵌 iframe 加载官方 DSH WebUI（/ai-official/ 反向代理），
      // 保留 Aeolus 顶栏/侧栏，官方界面与功能 100% 原生。
      { path: 'ai', name: 'ai-assistant', component: AiOfficialFrameView, meta: { title: 'AI 助手', kind: 'aiAssistant', id: '' } },
      { path: 'groups', name: 'groups', component: GroupsView, meta: { title: '群组', kind: 'groups', id: '' } },
      // 系统设置不再有一级页面（侧栏分组只负责展开子菜单）；旧 /settings 收藏地址落到个人中心
      { path: 'settings', redirect: { name: 'profile' } },
      // 三方集成：钉钉授权 / SSO / DWS 与企业微信 CLI 合并为同一入口的两个 tab
      // （复用 SettingsTabShell，与「外部凭证」同范式）。父路由保留原 name/meta，
      // 旧钉钉深链重定向仍指向 integrations-settings，会落到默认钉钉 tab。
      {
        path: 'settings/integrations',
        name: 'integrations-settings',
        component: SettingsTabShell,
        redirect: { name: 'integrations-dingtalk' },
        meta: {
          title: '三方集成', kind: 'sys-integrations', perms: ['admin:bot', 'admin:sso'],
          tabs: [
            { label: '钉钉', to: '/settings/integrations/dingtalk' },
            { label: '企业微信', to: '/settings/integrations/wecom' },
          ],
        },
        children: [
          // 钉钉页同时承载机器人授权（admin:bot）与钉钉 SSO（admin:sso）两块，取并集；
          // 页内再按各自权限点分块渲染，避免只有 SSO 权限的人看到一片 403。
          { path: 'dingtalk', name: 'integrations-dingtalk', component: DingtalkSettingsView, meta: { title: '钉钉集成', kind: 'sys-dingtalk', id: '', perms: ['admin:bot', 'admin:sso'] } },
          { path: 'wecom', name: 'wecom-settings', component: WecomSettingsView, meta: { title: '企业微信集成', kind: 'sys-wecom', id: '', perm: 'admin:bot' } },
        ],
      },
      // 机器人：一级分组，含全局配置（置首）、凭证管理与实例管理；差异化渠道配置仍在各自系统设置页。
      // 纯分组路由（无 component / 无 meta.tabs），子页直接渲染，唯一入口在侧栏二级菜单。
      {
        path: 'bot',
        name: 'bot-settings',
        redirect: { name: 'bot-manage' },
        children: [
          { path: 'assembly', name: 'bot-assembly', component: BotAssemblyView, meta: { title: '全局配置', kind: 'botcfg', id: 'assembly', perm: 'admin:bot' } },
          { path: 'credentials', name: 'bot-credentials', component: BotRobotView, meta: { title: '凭证管理', kind: 'botcfg', id: 'credentials', perm: 'admin:bot' } },
          { path: 'instances', name: 'bot-instances', component: BotInstancesView, meta: { title: '实例管理', kind: 'botcfg', id: 'instances', perm: 'admin:bot' } },
        ] },
      // 一级仪表盘：Bot 管理侧栏节点点击直达；旧三个子路由保留兼容收藏夹深链
      { path: 'bot/manage', name: 'bot-manage', component: BotManagementView, meta: { title: 'Bot 管理', kind: 'botcfg', id: 'manage', perm: 'admin:bot' } },
      // LangBot 式二级菜单：同一装配壳按 meta.section 渲染，数据均来自现有控制面/工作台。
      { path: 'bot/schedules', name: 'bot-schedules', component: BotSectionView, meta: { title: '定时任务', kind: 'bot-schedules', section: 'schedules', perm: 'admin:bot' } },
      { path: 'bot/bots', name: 'bot-bots', component: BotSectionView, meta: { title: '机器人', kind: 'bot-accounts', section: 'accounts', perm: 'admin:bot' } },
      { path: 'bot/processors', name: 'bot-processors', component: BotSectionView, meta: { title: '处理器', kind: 'bot-runners', section: 'runners', perm: 'admin:bot' } },
      { path: 'bot/knowledge', name: 'bot-knowledge', component: BotSectionView, meta: { title: '知识库', kind: 'bot-knowledge', section: 'knowledge', perm: 'admin:bot' } },
      { path: 'bot/extensions', name: 'bot-extensions', component: BotSectionView, meta: { title: '扩展', kind: 'bot-extensions', section: 'extensions', perm: 'admin:bot' } },
      // 外部服务凭证：风神 / MinIO / 和风天气（均为一次性外部凭证写入，极低频）
      {
        path: 'settings/credentials',
        name: 'credentials-settings',
        component: SettingsTabShell,
        redirect: { name: 'credentials-aeolus' },
        meta: {
          title: '外部凭证', kind: 'sys-credentials', perms: ['admin:aeolus', 'admin:minio', 'admin:qweather'],
          tabs: [
            { label: '风神凭证', to: '/settings/credentials/aeolus' },
            { label: 'MinIO 凭证', to: '/settings/credentials/minio' },
            { label: '和风天气凭证', to: '/settings/credentials/qweather' },
          ],
        },
        children: [
          { path: 'aeolus', name: 'credentials-aeolus', component: AeolusSettingsView, meta: { title: '风神凭证', kind: 'sys-aeolus', id: '', perm: 'admin:aeolus' } },
          { path: 'minio', name: 'credentials-minio', component: MinioSettingsView, meta: { title: 'MinIO 凭证', kind: 'sys-minio', id: '', perm: 'admin:minio' } },
          { path: 'qweather', name: 'credentials-qweather', component: QweatherSettingsView, meta: { title: '和风天气凭证', kind: 'sys-qweather', id: '', perm: 'admin:qweather' } },
        ] },
      // 数据连接器目录：只读盘点页，所有登录用户可看（详情内部信息由后端按权限收敛）
      { path: 'settings/sources', name: 'sources', component: SourceRegistryView, meta: { title: '数据连接器', kind: 'sys-sources', perm: 'view' } },
      // 旧路径深链兼容：机器人相关地址统一指向新一级模块
      { path: 'cron', redirect: { name: 'schedules' } },
      { path: 'settings/aeolus', redirect: { name: 'credentials-aeolus' } },
      { path: 'settings/minio', redirect: { name: 'credentials-minio' } },
      // 旧钉钉路径保留重定向：收藏夹/历史链接仍可用，统一落到新的三方集成地址。
      { path: 'settings/dingtalk', redirect: { name: 'integrations-settings' } },
      { path: 'settings/dingtalk/auth', redirect: { name: 'integrations-settings' } },
      { path: 'settings/dingtalk/robot', redirect: { name: 'bot-credentials' } },
      { path: 'settings/dingtalk/credentials', redirect: { name: 'bot-credentials' } },
      { path: 'settings/dingtalk/global', redirect: { name: 'bot-instances' } },
      { path: 'settings/dingtalk/instance', redirect: { name: 'bot-instances' } },
      { path: 'settings/dingtalk/instances', redirect: { name: 'bot-instances' } },
      { path: 'bot/dingtalk', redirect: { name: 'integrations-settings' } },
      { path: 'bot/global', redirect: { name: 'bot-instances' } },
      { path: 'bot/robot', redirect: { name: 'bot-credentials' } },
      { path: 'bot/instance', redirect: { name: 'bot-instances' } },
      // 站点负责人设置已并入「人事管理→组织架构」，旧地址重定向保证收藏链接可用
      { path: 'settings/managers', redirect: '/hr/org' },
      { path: 'riders', name: 'riders', component: RiderManageView, meta: { title: '骑手管理', kind: 'riders', id: '' } },
      { path: 'staff', name: 'staff', component: StaffManageView, meta: { title: '人员管理', kind: 'staff', id: '' } },
      // 原组织架构页四页签拆分：站点配置（业务线/城市/站点归属 + 负责人通知路由）、岗位设置（独立二级菜单）
      { path: 'hr/org', name: 'hr-org', component: StationConfigView, meta: { title: '站点配置', kind: 'hr-org', id: '' } },
      { path: 'hr/positions', name: 'hr-org-positions', component: PositionSettingsView, meta: { title: '岗位设置', kind: 'hr-org-positions', id: '' } },
      {
        path: 'settings/rbac',
        name: 'rbac',
        component: RbacView,
        redirect: { name: 'rbac-users' },
        // 三个页签分属账号 / 角色 / 数据权限三个权限点：入口对三者取并集，
        // 具体页签仍各自要求自己的权限点（子路由 meta.perm 覆盖父级）。
        meta: { title: '权限管理', kind: 'rbac', perms: ['admin:users', 'admin:roles', 'admin:data-perm'] },
        children: [
          { path: 'users', name: 'rbac-users', component: UsersView, meta: { title: '账号管理', kind: 'rbac-users', perm: 'admin:users' } },
          { path: 'roles', name: 'rbac-roles', component: RolesView, meta: { title: '角色管理', kind: 'rbac-roles', perm: 'admin:roles' } },
          // 旧「菜单权限」页已并入角色管理弹窗，保留地址重定向避免收藏夹 404
          { path: 'menus', redirect: { name: 'rbac-roles' } },
          // 密码策略已迁至「安全设置」；保留旧地址重定向避免收藏夹 404
          { path: 'policy', redirect: { name: 'security-policy' } },
          // 数据权限（行级可见范围）：此前只有后端接口，前端无入口
          { path: 'data-perm', name: 'rbac-data-perm', component: DataPermView, meta: { title: '数据权限', kind: 'rbac-data-perm', perm: 'admin:data-perm' } },
        ],
      },
      // 安全设置：合并页（密码与登录保护 / 在线会话 / 登录审计），复用设置类 tab 壳。
      // 三个页签共用 admin:policy 权限；旧 /settings/rbac/policy 深链重定向到首个页签。
      {
        path: 'settings/security',
        name: 'security',
        component: SettingsTabShell,
        redirect: { name: 'security-policy' },
        meta: {
          title: '安全设置', kind: 'security', perm: 'admin:policy',
          tabs: [
            { label: '密码与登录保护', to: '/settings/security/policy' },
            { label: '在线会话', to: '/settings/security/sessions' },
            { label: '登录审计', to: '/settings/security/login-audit' },
          ],
        },
        children: [
          { path: 'policy', name: 'security-policy', component: PolicyView, meta: { title: '密码策略', kind: 'security-policy', perm: 'admin:policy' } },
          { path: 'sessions', name: 'security-sessions', component: SessionsView, meta: { title: '在线会话', kind: 'security-sessions', perm: 'admin:policy' } },
          { path: 'login-audit', name: 'security-login-audit', component: LoginAuditView, meta: { title: '登录审计', kind: 'security-login-audit', perm: 'admin:policy' } },
        ],
      },
      {
        path: 'settings/profile',
        name: 'profile',
        component: ProfileInfoView,
        meta: { title: '个人中心', kind: 'profile' },
      },
    ],
  },
  // 兜底：未知路径（含拼写错误/已删除路由）渲染 404 页面，而非空白或静默跳首页
  { path: '/:pathMatch(.*)*', name: 'not-found', component: NotFoundView, meta: { title: '页面不存在' } },
];

// 菜单级权限：路由 → 菜单 key 的集中映射（key 与后端 menu-catalog.ts 逐项对齐）。
// 按 name 统一挂载而非逐条写 meta.menuKey：新增页面只在此补一行，避免漏挂导致守卫形同虚设。
// 子路由会继承父级 meta，故 parent 上的 key 同时覆盖其 tab/详情子页；子页自身声明则覆盖父级。
const MENU_KEY_BY_ROUTE = {
  home: 'home',
  'tasks-all': 'work:hub',
  history: 'work:history',
  schedules: 'work:cron',
  'cron-runs': 'work:cron-runs',
  assess: 'dash:assess',
  standard: 'dash:standard',
  'attend-period': 'dash:attendPeriod',
  'service-quality': 'dash:serviceQuality',
  'service-quality-history': 'history:serviceQuality',
  'single-assessment-history': 'history:singleAssessment',
  'weather-forecast': 'dash:weatherForecast',
  delivery: 'dash:delivery',
  timeout: 'dash:timeout',
  'im-contact': 'dash:imContact',
  unsatisfied: 'dash:unsatisfied',
  'bi-workbench': 'bi',
  'operation-log': 'sys:operationLog',
  'photo-rectify': 'tools:photoRectify',
  groups: 'tools:groups',
  'ai-assistant': 'aiAssistant',
  'integrations-settings': 'sys:integrations',
  'bot-manage': 'bot:manage',
  'bot-schedules': 'bot:schedules',
  'bot-bots': 'bot:bots',
  'bot-processors': 'bot:processors',
  'bot-knowledge': 'bot:knowledge',
  'bot-extensions': 'bot:extensions',
  'bot-assembly': 'bot:manage',
  'bot-credentials': 'bot:manage',
  'bot-instances': 'bot:manage',
  'credentials-settings': 'sys:credentials',
  sources: 'sys:sources',
  rbac: 'sys:rbac',
  'rbac-users': 'sys:rbac-users',
  'rbac-roles': 'sys:rbac-roles',
  'rbac-data-perm': 'sys:rbac-data-perm',
  security: 'sys:security',
  'security-policy': 'sys:security',
  'security-sessions': 'sys:security',
  'security-login-audit': 'sys:security',
  profile: 'sys:profile',
  riders: 'hr:riders',
  staff: 'hr:staff',
  'hr-org': 'hr:org',
  'hr-org-positions': 'hr:positions',
};
(function attachMenuKeys(list) {
  for (const r of list) {
    if (r.name && MENU_KEY_BY_ROUTE[r.name]) {
      r.meta = { ...(r.meta || {}), menuKey: MENU_KEY_BY_ROUTE[r.name] };
    }
    if (r.children) attachMenuKeys(r.children);
  }
})(routes);

// History 模式（无 #）：深链接需服务端回退到 index.html。
//   · 开发环境：Vite(appType='spa') 自带 history 回退，且会把 index.html 里的相对资源
//     重写为绝对路径，嵌套路由（/bot/global）也不会取错资源。
//   · 生产环境：由 Nest 的 SPA 回退中间件负责（apps/api/src/main.ts）。
//     缺少该回退时，刷新 /tasks 这类深层路由会 404。
const router = createRouter({
  history: createWebHistory(),
  routes,
});

// 全局鉴权守卫：未登录访问受保护页 → 重定向到登录页并保留来源；
// 已登录访问登录页 → 跳回首页；引导阶段确保会话校验完成。
router.beforeEach(async (to) => {
  const auth = useAuthStore();
  // 必须无条件 await：bootstrap 内部已幂等（共享 Promise），
  // 这里若改成「只在未引导时才等」，就会与 App.vue 的 onMounted 抢跑，
  // 拿到未填充的登录态而误判未登录。
  await auth.bootstrap();
  // 非阻塞校验权限快照：管理员改了角色权限后，前端缓存的 perms 会自动跟上（15 秒节流）。
  void auth.refreshPermsIfChanged();

  // 初始密码未修改：后端已拦截所有业务接口，前端同步把用户钉在个人中心改密
  if (auth.authenticated && auth.mustChange && to.path !== '/settings/profile') {
    return { path: '/settings/profile' };
  }

  if (to.meta && to.meta.public) {
    if (auth.authenticated) return { path: '/' };
    return true;
  }
  if (!auth.authenticated) {
    const redirect = to.fullPath && to.fullPath !== '/' ? to.fullPath : null;
    return redirect
      ? { path: '/login', query: { redirect } }
      : { path: '/login' };
  }
  // 权限点守卫：仅体验层收敛，真正的越权防护在后端 AccessGuard。
  // 无权限时回首页，而不是跳登录页（会话仍有效，跳登录会造成"反复登录"错觉）。
  // meta.perms 为「任一满足即可」的权限点数组（用于合并后的设置页，如外部服务凭证）。
  if (to.meta && to.meta.perm && !auth.hasPerm(to.meta.perm)) {
    return { path: '/' };
  }
  if (to.meta && Array.isArray(to.meta.perms) && to.meta.perms.length && !to.meta.perms.some((p) => auth.hasPerm(p))) {
    return { path: '/' };
  }
  // 菜单级守卫：手输 URL 也要遵守菜单授权；同样是体验层，不替代后端 AccessGuard。
  // 后端下发的 menus 已与权限码取交集，这里无需重复判断 perm。
  if (to.meta && to.meta.menuKey && !auth.hasMenu(to.meta.menuKey)) {
    return { path: '/' };
  }
  return true;
});

// 站点标题统一为「Aeolus WorkBench - <页面标题>」，页面标题取当前最深匹配路由的 meta.title。
// 放在 afterEach：此时重定向已解析完毕，to 是最终落地的路由，避免拿到中间重定向项。
const SITE_TITLE = 'Aeolus WorkBench';
router.afterEach((to) => {
  document.title = to.meta.title ? `${SITE_TITLE} - ${to.meta.title}` : SITE_TITLE;
});

export default router;
