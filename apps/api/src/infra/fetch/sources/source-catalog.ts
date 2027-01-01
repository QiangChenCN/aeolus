/**
 * 取数基座目录（单一事实源）。
 *
 * 这里登记当前由 Nest 承载的取数服务：FetchModule 下的 13 个来源服务，
 * 以及散落在业务模块中的 4 个取数服务与 1 个钉钉 ID 取数基座。
 * 前端只渲染 GET /api/settings/sources 的下发结果，不硬编码任何基座清单。
 *
 * 注意：本目录只描述“现状元数据”，不提供动态执行能力。新增一个真正的取数服务
 * 仍需建服务文件 + FetchModule 注册 + Controller 端点（带 @RequirePerm）。
 */

export type SourceAuth = 'aeolus' | 'quark' | 'dingtalk' | 'none';

export interface SourceEndpoint {
  method: 'GET' | 'POST';
  path: string;
  /** 该入口的中文功能说明。 */
  desc: string;
}

export interface SourceCatalogItem {
  id: string;
  name: string;
  /** 展示标签（如「导出」），清单与详情均可见。 */
  tags?: string[];
  desc: string;
  /** 提供该取数能力的服务类名。 */
  service: string;
  /** 服务源文件（相对仓库根），仅详情可见。 */
  file: string;
  /** 对外 HTTP 入口；空数组表示只被内部服务调用。 */
  endpoints: SourceEndpoint[];
  /** 依赖的登录态，供前端结合现有状态胶囊渲染徽标。 */
  dependsOn: SourceAuth;
  /** 主要落盘 / 数据表，仅详情可见。 */
  storage: string[];
  /** 关联看板或下游消费者。 */
  linked: string[];
  /** 原始层 kind（RAW_KINDS 子集）。 */
  rawKinds?: string[];
  /** 关联的任务 id（tasks.json）。 */
  tasks?: string[];
  /** 可用参数，仅详情可见。 */
  params?: string[];
  /** 补充说明，仅详情可见。 */
  notes?: string;
}

const KPI_EXPORT_PARAMS = [
  'date：日期 YYYY-MM-DD（北京时间，指定则取该日全天；缺省用本月1号到T-1，今天为1号时退化为上月整月）',
  'start_ms / end_ms：毫秒时间窗；给了就覆盖 date / 默认窗，按北京时间自然日切片',
  'plan_type：方案类型（默认 UPLUS_AGENCY = UB商绩效）',
  'query_param：其余上游 queryParam（如 agency_id 等筛选项）',
  'cookie：可选，缺省使用 AeolusCookieService 共享登录态',
];

const KPI_EXPORT_NOTES =
  '三个入口共用 KpiPerfExportService，直调上游 POST https://httpizza.ele.me/xtop/xtop.performance.fs.opp.perfDetail.exportDetail/1.0，body = {params:{request:{planType,tabCode,queryParam:{ds:[startMs,endMs]}}}}，返回 data.data（base64 xlsx）+ fileName/extension。\n' +
  '页面原链路是 asyncExportDetail（返回 DATA_NOT_TOO_MUCH 才走 exportDetail；否则转后台整理）→ queryDownloadRecords 轮询 INIT/SUCCESS/FAILED → getDownloadUrl 下载；后台整理耗时数分钟且失败率高。\n' +
  '实测安全切片：TRACK_UB 1 天（2 天超限，单日约 8300 行 / 2.5MB，6~7s）、DAY_DATA_UB 31 天（整月 33KB，1.4s）、RIDER_DAY_DATA_UB 7 天（10 天超限，7 天 960KB，4.2s）。切片间固定间隔 60s（10s 会撞 code=303「请求太频繁！」）；某片仍报「导出数据量大于同步导出最大限制」时自动减半切片重试，不吞错误。code=303 同时是限流码，两种语义靠 message 区分。\n' +
  '单次最多 31 个自然日（与上游 DateRangePicker limitDays 对齐）；「请求太频繁！」按 60s/90s 退避重试；401/result is null 自动重登重试一次。多片按原表头拼接，不做字段映射。';

export const SOURCE_CATALOG: SourceCatalogItem[] = [
  {
    id: 'delivery-fetch',
    name: '运单明细导出',
    tags: ['导出'],
    desc: '按日期/站点/时间窗完整导出风神运单明细，走三段式异步导出、无分页兜底。连接器只取数，出口是上游 xlsx 原始字节。',
    service: 'DeliveryFetchService',
    file: 'apps/api/src/infra/fetch/sources/delivery-fetch.service.ts',
    endpoints: [
      { method: 'GET', path: '/api/fetch/orders', desc: '按日期/时间窗/站点三段式导出运单明细，直接返回上游 xlsx 文件' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: [],
    params: [
      'team_ids：风神站点 ID 列表，导出时按站点过滤（逗号分隔）；不传则全站',
      'date：日期（YYYY-MM-DD，北京时间，默认今天）',
      'start_ms / end_ms：毫秒时间窗；不传时按 date 取全天',
      'time_field：时间字段，可选 trackingCreated / platformBooked / trackingFinish（默认 trackingFinish）',
      'force=1：跳过结果缓存强制重取',
    ],
    notes: '完整取数由 DeliveryFetchService.fetchOrders 编排：先 cookie 探活（无效则登录取 cookie 再探活），再由 DeliveryExportService 做三段式异步导出（触发 → 轮询 → 取签名 URL → 下载 xlsx），失败或返回空时直接报出真实错误。\n出口是**上游 xlsx 原始字节**（Buffer），不解析、不做字段映射；xlsx → 行的解析由调用方调用 common/delivery-xlsx-parse.ts 的 parseXlsxBytes（字段映射口径收敛在 @aeolus/shared 公共字典 CN2EN）。',
  },
  {
    id: 'kpi-order-export',
    name: '考核运单明细导出',
    tags: ['导出'],
    desc: '按页面默认窗（本月1号到T-1）或指定区间导出「绩效考核明细 → UB考核运单明细」xlsx，直调上游同步 exportDetail，绕开后台异步整理与失败态。连接器只取数，出口是上游 xlsx（多片按原表头拼接）。',
    service: 'KpiPerfExportService',
    file: 'apps/api/src/infra/fetch/sources/kpi-perf-export.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/kpi-order-export', desc: '按日期/时间窗同步导出 UB考核运单明细，返回 xlsx 文件' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: [],
    params: KPI_EXPORT_PARAMS,
    notes: KPI_EXPORT_NOTES,
  },
  {
    id: 'kpi-day-data-export',
    name: 'UB日指标达成导出',
    tags: ['导出'],
    desc: '导出「绩效考核明细 → UB日指标达成」xlsx（DAY_DATA_UB），直调上游同步 exportDetail，整月可一次取回，绕开后台异步整理。',
    service: 'KpiPerfExportService',
    file: 'apps/api/src/infra/fetch/sources/kpi-perf-export.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/kpi-day-data-export', desc: '按日期/时间窗同步导出 UB日指标达成，返回 xlsx 文件' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: [],
    params: KPI_EXPORT_PARAMS,
    notes: KPI_EXPORT_NOTES,
  },
  {
    id: 'kpi-rider-day-export',
    name: 'UB骑手日明细导出',
    tags: ['导出'],
    desc: '导出「绩效考核明细 → UB骑手日明细」xlsx（RIDER_DAY_DATA_UB），直调上游同步 exportDetail，默认 7 天一片，绕开后台异步整理。',
    service: 'KpiPerfExportService',
    file: 'apps/api/src/infra/fetch/sources/kpi-perf-export.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/kpi-rider-day-export', desc: '按日期/时间窗同步导出 UB骑手日明细，返回 xlsx 文件' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: [],
    params: KPI_EXPORT_PARAMS,
    notes: KPI_EXPORT_NOTES,
  },
  {
    id: 'delivery-query',
    name: '运单明细查询',
    tags: ['API'],
    desc: '按 日期/站点/骑手 实时打 queryTracking，返回上游原始明细行，不落盘。与「运单明细导出」互补——导出走异步三段式，本基座交互式点查即时返回。',
    service: 'DeliveryQueryService',
    file: 'apps/api/src/infra/fetch/sources/delivery-query.service.ts',
    endpoints: [
      { method: 'GET', path: '/api/fetch/orders-query', desc: '按日期/站点/骑手实时查询运单明细（展示列投影在调用方）' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['其他程序 / AI Agent 调用'],
    params: [
      'date：日期 YYYY-MM-DD（北京时间，默认今天）',
      'team_ids：风神站点 ID，逗号分隔；不传=全站（下推 teamIds）',
      'rider：骑手 ID 或姓名（下推 knightInfo，仅返回该骑手单据）',
      'time_field：trackingFinish / trackingCreated / platformBooked（默认 trackingFinish）',
    ],
    notes: 'queryOrders() 含下推/翻页/切片；cookie 探活由 AeolusCookieService 负责，会话失效、限流等错误直接报出真实错误。\n连接器只取数，出口是**上游原始行**；展示列投影（时间格式化 / 枚举翻译 / 布尔）是调用方的事（modules/delivery/delivery-normalize 的 normalizeOrderRow）。\n返回 {ok, date, team_ids, rider, total, rows, columns, elapsed_sec, truncated}。\n站点/骑手均下推上游，通常命中少量页；全站无骑手且单日>9000 单时按 4 时段切片（可能数十秒）。翻页上限 190 页，超限 truncated=true。\n⚠️ 运维须知：上游 queryTracking 有**按分钟计费的大页配额** —— pageSize=50 的翻页请求在配额耗尽时被拒（REQUEST_TOO_FREQUENT /「请求太频繁」），而 pageSize=1 的探活仍放行；本连接器按约定**不做退避重试**，遇限流立即如实报错，调用方需自行重试（间隔建议 ≥ 1 分钟）。',
  },
  {
    id: 'violation-csv',
    name: '违规处罚明细导出',
    tags: ['导出'],
    desc: '按时间窗导出违规处罚明细 CSV，供考核看板与申诉提醒任务复用。连接器只取数，出口是上游 CSV 原始字节（GBK，解码由调用方做）。',
    service: 'ViolationFetchService',
    file: 'apps/api/src/infra/fetch/sources/violation-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/violation-csv', desc: '按毫秒时间窗导出违规处罚 CSV 原始字节与下载地址' },
    ],
    dependsOn: 'aeolus',
    storage: ['PG violation_realtime', 'PG violation'],
    linked: ['考核看板', '申诉提醒任务'],
  },
  {
    id: 'violation-list',
    name: '违规处罚明细查询',
    tags: ['API'],
    desc: '违规处罚明细分页查询接口，支持站点/骑手下推、逐日与时段切片、单日/区间全量；另有每日定时回补历史表。',
    service: 'ViolationListFetchService',
    file: 'apps/api/src/infra/fetch/sources/violation-list-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/violation-list', desc: '违规处罚明细分页查询，支持站点/骑手下推' },
      { method: 'POST', path: '/api/fetch/violation-range', desc: '违规处罚明细整段区间全量，自动翻页与切片' },
    ],
    dependsOn: 'aeolus',
    storage: ['PG violation'],
    linked: ['违规处罚看板', '考核看板'],
    params: [
      'start_ms / end_ms：毫秒时间窗（必填，按北京时间逐日切窗口）',
      'team_ids：风神站点 ID，逗号分隔或数字数组；下推上游按站点过滤',
      'rider：骑手 ID 或姓名，下推上游',
      'page_no / page_size：单页查询参数（violation-list 默认 1/10；violation-range 默认 200）',
    ],
    notes: '字段映射与 CSV 导出共用 @aeolus/shared 公共字典的违规区块（normalizeViolationRow / violationId）。\n连接器只取数，出口是**上游原始行**；字典归一是调用方的事。\n整段全量先逐日切开；单日总量超 9000 且无下推时再按 4 时段切片，避免上游跨度/翻页上限。\ncookie 探活由 AeolusCookieService 负责，会话失效、限流等错误直接报出真实错误。',
  },
  {
    id: 'attendance',
    name: '实时考勤查询',
    tags: ['API'],
    desc: '按站点与排班时段拉取在线率汇总指标与骑手实时考勤原始 JSON，标准达成链路按站调用。',
    service: 'AttendanceFetchService',
    file: 'apps/api/src/infra/fetch/sources/attendance-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/attendance-query', desc: '单站实时考勤查询：返回汇总指标 statistics 与骑手明细 raw/data' },
      { method: 'POST', path: '/api/fetch/attendance-raw', desc: '单站实时考勤原始 JSON' },
      { method: 'POST', path: '/api/fetch/attendance-snapshot', desc: '单站实时考勤取数并刷新实时考勤快照' },
    ],
    dependsOn: 'aeolus',
    storage: ['biz.attendance_realtime（payload JSONB，清空重写）'],
    linked: ['标准达成', '其他程序 / AI Agent 调用'],
    params: [
      'team_id：风神站点 ID（必填，按用户站点数据权限裁剪）',
      'time_code：排班时段编码（如 150=夜宵1；attendance-query / attendance-raw 必填）',
      'shifted_offline：是否包含排班离线骑手（0/1，默认 0）',
      'cookie：可选，缺省使用 AeolusCookieService 共享登录态',
    ],
    notes: '上游 POST .../xtop.fs.special.realtimeattendance.queryAttendanceStatistics/1.0（{teamId}）与 listAttendance/1.0（{teamId,timeCode,shiftedOffline:0}）。\n连接器只取数，出口为上游原始信封 raw 与 result.data（骑手列表）、statistics（在线率/站点人数/排出勤人数等），展示列与时长格式化由调用方做。\n瞬态网络故障、5xx/429 退避重试 2 次；401/异常信封不重试。',
  },
  {
    id: 'attendance-export',
    name: '实时考勤导出',
    tags: ['导出'],
    desc: '按站点列表导出风神「实时考勤」考勤表，连接器只取数（返回 OSS 签名 xlsx 链接或原始字节），不解析表体。',
    service: 'RealtimeAttendanceExportService',
    file: 'apps/api/src/infra/fetch/sources/realtime-attendance-export.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/attendance-export', desc: '按站点列表触发实时考勤导出，返回 xlsx 签名链接；download=1 时直接返回 xlsx 原始字节' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['其他程序 / AI Agent 调用'],
    params: [
      'team_ids（或 team_id）：风神站点 ID 列表（必填，对应页面弹窗「全部 / 指定」站点，按用户站点数据权限裁剪）',
      'download=1：可选，下载 xlsx 原始字节并在 X-Download-Url 响应头回传签名链接',
      'cookie：可选，缺省使用 AeolusCookieService 共享登录态',
    ],
    notes: '上游 POST https://httpizza.ele.me/xtop/xtop.fs.special.realtimeattendance.exportAttendance/1.0，body = {params:{request:{teamIds}}}，返回 result.data.url（OSS 临时 xlsx 签名链接，免鉴权下载，上游文件名「实时考勤数据.xlsx」）。\n与「出勤统计导出」（exportStatistics）不同，本连接器对应「实时考勤」页的「导出考勤表」。',
  },
  {
    id: 'attendance-statistic-query',
    name: '出勤统计查询',
    tags: ['API'],
    desc: '按站点与日期区间查询风神「出勤统计」统计表原始 JSON，连接器只取数、不落盘，与「出勤统计导出」互补。',
    service: 'ExamineStatisticsQueryService',
    file: 'apps/api/src/infra/fetch/sources/attendance-statistic-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/attendance-statistic-query', desc: '单站按日期区间查询出勤统计原始 JSON（knightStatisticList / updateTime）' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['其他程序 / AI Agent 调用'],
    params: [
      'team_id：风神站点 ID（必填，按用户站点数据权限裁剪）',
      'start_date / end_date：日期 YYYY-MM-DD（必填，含两端，按北京时间）',
      'cookie：可选，缺省使用 AeolusCookieService 共享登录态',
    ],
    notes: '上游 POST https://httpizza.ele.me/xtop/xtop.fs.special.examine.listExamineStatistics/1.0，body = {params:{request:{teamId,startDate,endDate}}}。\n出口为上游原始信封 raw 与 result.data（{knightStatisticList, updateTime}），展示列/状态枚举由调用方自行翻译。\n会话失效立即抛 SchedAuthError（code=401），瞬态网络/限流按 2s/3s 递增退避重试 3 次。',
  },
  {
    id: 'attendance-statistic-export',
    name: '出勤统计导出',
    tags: ['导出'],
    desc: '按站点列表与日期区间触发风神「出勤统计」导出统计数据，连接器只取数（返回 OSS 签名 xlsx 链接或原始字节），不解析表体。',
    service: 'ExamineStatisticsExportService',
    file: 'apps/api/src/infra/fetch/sources/attendance-statistic-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/attendance-statistic-export', desc: '触发出勤统计导出，返回 xlsx 签名链接；download=1 时直接返回 xlsx 原始字节' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['其他程序 / AI Agent 调用'],
    params: [
      'team_ids（或 team_id）：风神站点 ID 列表（必填，按用户站点数据权限裁剪）',
      'start_date / end_date：日期 YYYY-MM-DD（必填，上游页面限制跨度 ≤90 天，勿跨时段灰度）',
      'download=1：可选，下载 xlsx 原始字节并在 X-Download-Url 响应头回传签名链接',
      'cookie：可选，缺省使用 AeolusCookieService 共享登录态',
    ],
    notes: '上游 POST https://httpizza.ele.me/xtop/xtop.fs.special.examine.exportStatistics/1.0，body = {params:{request:{teamIds,startDate,endDate}}}，返回 result.data.url（OSS 临时 xlsx 签名链接，免鉴权下载）。\n与「导出明细数据」（exportStatisticsDetail）不同，本连接器对应页面上的「导出统计数据」。\n上游页面限制导出时间段不超过 90 天且不得跨站点灰度生效日；超出时由上游判定并返回真实错误。',
  },
  {
    id: 'schedule',
    name: '排班统计查询',
    tags: ['API'],
    desc: '按站点与日期拉取排班目标数据，标准达成链路按站调用。',
    service: 'ScheduleFetchService',
    file: 'apps/api/src/infra/fetch/sources/schedule-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/sched-raw', desc: '单站按天拉取排班统计原始行' },
    ],
    dependsOn: 'aeolus',
    storage: ['runtime/raw/sched_*'],
    linked: ['标准达成'],
    rawKinds: ['sched'],
  },
  {
    id: 'schedule-export',
    name: '排班统计导出',
    tags: ['导出'],
    desc: '多站导出排班统计 xlsx，连接器只取数（返回原始字节），解析为站×日×时段排班满足率由调用方做，供排班出勤「预排班」tab。',
    service: 'ScheduleExportFetchService',
    file: 'apps/api/src/infra/fetch/sources/schedule-export.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/sched-export', desc: '多站导出排班统计 xlsx（调用方解析为各时段满足率）' },
    ],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['排班出勤'],
    rawKinds: [],
  },
  {
    id: 'board',
    name: '商站任务看板取数',
    desc: '拉取商站任务列表原始 JSON，供任务管线渲染图片并推送钉钉。',
    service: 'BoardFetchService',
    file: 'apps/api/src/infra/fetch/sources/board-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/run', desc: '任务中心下发任务：task_id=task_board' },
    ],
    dependsOn: 'aeolus',
    storage: ['runtime/jobs/board/out/task_list_raw.json'],
    linked: ['任务中心'],
    tasks: ['task_board'],
  },
  {
    id: 'contact-im',
    name: 'IM 电联取数',
    desc: '从 Quark/FBI 报表拉取电联与 IM 回复明细，连接器只取数（返回原始响应体），透视表展开由调用方做。',
    service: 'ContactImFetchService',
    file: 'apps/api/src/infra/fetch/sources/contact-im-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/fetch/contact-im', desc: '按日期/大区从 Quark/FBI 报表取电联与 IM 回复透视表' },
    ],
    dependsOn: 'quark',
    storage: [],
    linked: ['IM 电联看板'],
    notes: '报表 ID 473269 / 数据集 77667002，依赖 Quark DA cookie。\n连接器只取数，出口是 WidgetAction 原始响应文本；透视表展开与列名映射在调用方侧（common/quark-report-parse.ts 的 parseContactImReport），字段定义在共享包 @aeolus/shared（CONTACT_IM_FIELD_*）。',
  },
  {
    id: 'teams',
    name: '风神站点目录',
    desc: '拉取全量站点目录并落盘，5 分钟缓存；风神不可达时回落本地缓存，前端与 Python 共用。',
    service: 'TeamsFetchService',
    file: 'apps/api/src/infra/fetch/sources/teams-fetch.service.ts',
    endpoints: [
      { method: 'GET', path: '/api/fetch/teams', desc: '全量风神站点目录，?force=1 跳过缓存强制重取' },
      { method: 'GET', path: '/api/teams', desc: '站点目录（按用户站点数据权限过滤后下发）' },
    ],
    dependsOn: 'aeolus',
    storage: ['runtime/teams.json'],
    linked: ['站点配置', '各看板站点选择器', 'Python 计算侧'],
    notes: '?force=1 可跳过缓存强制重取。',
  },
  {
    id: 'visit',
    name: '商家拜访取数',
    desc: '拉取考核口径的商家拜访/回访记录，自动取数时尽力而为调用。',
    service: 'VisitFetchService',
    file: 'apps/api/src/modules/assessment/visit-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/assessment-fetch/visit', desc: '拉取商家拜访/回访记录' },
    ],
    dependsOn: 'aeolus',
    storage: ['PG visit_history'],
    linked: ['考核看板'],
  },
  {
    id: 'delivery-timeout',
    name: '配送超时刷新取数',
    desc: '配送超时看板刷新时拉取运单明细并写入实时表，供 Python 计算服务读取。',
    service: 'DeliveryTimeoutRefreshService',
    file: 'apps/api/src/modules/delivery-timeout/delivery-timeout-refresh.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/delivery-timeout/refresh', desc: '同步拉取当日运单明细' },
    ],
    dependsOn: 'aeolus',
    storage: ['PG delivery_realtime'],
    linked: ['配送超时看板'],
  },
  {
    id: 'dingtalk-id',
    name: '钉钉 ID 取数基座',
    desc: '全系统唯一的 openDingTalkId 获取入口：先读缓存，未命中再按姓名搜索通讯录，不写花名册。',
    service: 'DingtalkIdBaseService',
    file: 'apps/api/src/modules/dingtalk-id/dingtalk-id-base.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/notify/station-managers/resolve', desc: '手动解析站点负责人 openDingTalkId' },
    ],
    dependsOn: 'dingtalk',
    storage: ['runtime/manager_ids_cache.json'],
    linked: ['钉钉通知', '站点负责人配置', '任务管线'],
    notes: '@Global() 模块；读 staff_roster 的手机号仅用于同名消歧。',
  },
  {
    id: 'orange-storm',
    name: '橙色风暴取数',
    desc: '按 hitTime 时间窗分页拉取 QC 判定列表；申诉任务复用同一基座。',
    service: 'OrangeStormFetchService',
    file: 'apps/api/src/infra/fetch/sources/orange-storm-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/run', desc: '任务中心下发任务：task_id=orange_storm / orange_storm_appeal' },
    ],
    dependsOn: 'aeolus',
    storage: ['runtime/jobs/orange_storm/out/', 'runtime/jobs/orange_storm_appeal/out/'],
    linked: ['任务中心'],
    tasks: ['orange_storm', 'orange_storm_appeal'],
  },
  {
    id: 'ruledoc',
    name: '规则文档取数',
    desc: '按规则 ID 拉取规则文档正文并落盘为 HTML/Markdown。',
    service: 'RuledocFetchService',
    file: 'apps/api/src/infra/fetch/sources/ruledoc-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/run', desc: '任务中心下发任务：task_id=rule_doc' },
    ],
    dependsOn: 'aeolus',
    storage: ['runtime/jobs/ruledoc/out/rule_doc_*'],
    linked: ['任务中心'],
    tasks: ['rule_doc'],
  },
  {
    id: 'equipment',
    name: '装备点亮取数',
    desc: '拉取骑手装备数据（连接器只取数，返回 Quark 报表原始响应体），生成点亮/未点亮 CSV 由任务管线做，供通知链路使用。',
    service: 'EquipmentFetchService',
    file: 'apps/api/src/infra/fetch/sources/equipment-fetch.service.ts',
    endpoints: [
      { method: 'POST', path: '/api/run', desc: '任务中心下发任务：task_id=task_equipment' },
    ],
    dependsOn: 'aeolus',
    storage: ['runtime/jobs/equipment/out/rider_equipment_*'],
    linked: ['任务中心'],
    tasks: ['task_equipment'],
  },
];
