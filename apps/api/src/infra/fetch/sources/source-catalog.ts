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

export type SourceTrigger = '手动' | '定时' | '自动' | '任务管线' | '内部调用' | '外部调用';
export type SourceAuth = 'aeolus' | 'quark' | 'dingtalk' | 'none';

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
  trigger: SourceTrigger;
  /** 对外 HTTP 入口；空数组表示只被内部服务调用。 */
  endpoints: string[];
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

export const SOURCE_CATALOG: SourceCatalogItem[] = [
  {
    id: 'orders',
    name: '运单明细导出',
    tags: ['导出'],
    desc: '按时间窗拉取风神运单明细，仅走异步导出、无分页兜底，是运单/超时/考核等看板的共同取数入口。',
    service: 'OrdersFetchService',
    file: 'apps/api/src/infra/fetch/sources/orders-fetch.service.ts',
    trigger: '手动',
    endpoints: ['GET /api/fetch/orders', 'POST /api/fetch/refresh-orders', 'POST /api/fetch/orders-raw'],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['运单明细', '配送超时', '考核看板', '标准达成'],
    rawKinds: ['orders'],
    params: [
      'team_ids：风神站点 ID 列表，导出时按站点过滤（数字数组或逗号分隔）；不传则全站',
      'date：日期（YYYY-MM-DD，北京时间，默认今天）',
      'time_field：时间字段，可选 trackingCreated / platformBooked / trackingFinish（默认 trackingFinish）',
      'start_ms / end_ms：毫秒时间窗（orders-raw 端点）；不传时按 date 取全天',
      'teams：站点列表（refresh-orders 端点，导出时按这些站点过滤并落盘）',
    ],
    notes: '取数由 DeliveryExportService 承担：三段式异步导出（触发 → 轮询 → 取签名 URL → 下载 xlsx）并解析成中英双键行，失败或残缺直接报错（无分页兜底）。字段映射（中文表头 ↔ 英文键）收敛在 @aeolus/shared 公共字典，导出与 API 共用。\n服务本身不落盘，只返回行数据。\n下游调用方：\n标准达成阶段 0 → runtime/raw/orders_*（按站点分组落 JSON 文件）\n运单明细看板 → PG delivery_realtime（整日覆盖写）\n配送超时看板 → PG delivery_realtime（整日覆盖写）\n考核看板 → PG delivery_realtime（实时整日覆盖）/ PG delivery_history（与运单明细看板共用，每日 04:00 滚动回补）',
  },
  {
    id: 'delivery-query',
    name: '运单明细查询',
    tags: ['API'],
    desc: '运单明细实时查询基座：按 日期/站点/骑手 实时打 queryTracking，返回归一化明细行，不落盘。与「运单明细导出」互补——导出整站落库免限流，本基座交互式点查即时返回。',
    service: 'DeliveryQueryService',
    file: 'apps/api/src/infra/fetch/sources/delivery-query.service.ts',
    trigger: '外部调用',
    endpoints: ['GET /api/fetch/orders-query'],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['OrdersFetchService（导出后对账打第 1 页）', '其他程序 / AI Agent 调用'],
    params: [
      'date：日期 YYYY-MM-DD（北京时间，默认今天）',
      'team_ids：风神站点 ID，逗号分隔；不传=全站（下推 teamIds）',
      'rider：骑手 ID 或姓名（下推 knightInfo，仅返回该骑手单据）',
      'time_field：trackingFinish / trackingCreated / platformBooked（默认 trackingFinish）',
    ],
    notes: '两层职责：底层 query() 单次请求（OrdersFetchService 对账用）；编排层 queryOrders() 含下推/翻页/切片/会话自愈/限流退避/归一化/去重。\n返回 {ok, date, team_ids, rider, total, rows, columns, elapsed_sec, truncated, stats}。rows 为归一化行（与 /api/delivery/orders 同构）。\n站点/骑手均下推上游，通常命中少量页；全站无骑手且单日>9000 单时按 4 时段切片（可能数十秒）。翻页上限 190 页，超限 truncated=true。',
  },
  {
    id: 'knight-detail-query',
    name: '骑手明细查询',
    tags: ['API'],
    desc: '骑手档案明细实时查询基座：按 姓名/站点/在职状态 调风神 HR 接口（kunkka-svr/ehr/staff/knight/list），返回上游原生行，不落盘。提供单页与全量两种入口。',
    service: 'KnightDetailQueryService',
    file: 'apps/api/src/infra/fetch/sources/knight-detail-query.service.ts',
    trigger: '外部调用',
    endpoints: ['GET /api/fetch/knights-query', 'POST /api/fetch/knights-all'],
    dependsOn: 'aeolus',
    storage: [],
    linked: ['骑手管理页', '其他程序 / AI Agent 调用'],
    params: [
      'page_index / page_size：分页参数（单页入口，page_size 上限 2000，默认 100）',
      'staff_name：骑手姓名，下推上游 staffName（实测 count 会变化）',
      'department_id：风神站点 ID，下推上游 departmentId（实测 count 会变化）',
      'work_status：1=在职 / 2=离职，下推上游 workStatus；不传=不过滤',
      'page_size：全量入口每页行数（默认 500，上限 2000）',
    ],
    notes: '上游 GET 返回 {err_code, code, msg, data:{count, list}}；本基座把 data.list 原样返回（英文键），中文列名与 workStatus 枚举释义收敛在 @aeolus/shared 的 KNIGHT_FIELD_LABELS / KNIGHT_ENUM_DICT。\n上游默认不过滤在职状态（默认口径含离职）；要只看在职须显式传 work_status=1。knightId 实测不是有效过滤参数，不对外暴露。\n鉴权复用 AeolusCookieService 的 AEOLUS_MOZI_TOKEN（与 Quark getReport 同域）；会话失效（HTTP 403 + 请重新登录）自动 relogin，限流/网络失败走 FetchPaceService AIMD 退避。全量入口翻页上限 100 页，按 knightId 去重。',
  },
  {
    id: 'violation-csv',
    name: '违规处罚明细导出',
    tags: ['导出'],
    desc: '按时间窗导出违规处罚明细 CSV，供考核看板与申诉提醒任务复用。',
    service: 'ViolationFetchService',
    file: 'apps/api/src/infra/fetch/sources/violation-fetch.service.ts',
    trigger: '内部调用',
    endpoints: ['POST /api/fetch/violation-csv'],
    dependsOn: 'aeolus',
    storage: ['PG violation_realtime', 'PG violation'],
    linked: ['考核看板', '申诉提醒任务'],
    rawKinds: ['violation'],
  },
  {
    id: 'violation-list',
    name: '违规处罚明细查询',
    tags: ['API'],
    desc: '违规处罚明细分页查询接口，支持站点/骑手下推、逐日与时段切片、单日/区间全量；另有每日定时回补历史表。',
    service: 'ViolationListFetchService',
    file: 'apps/api/src/infra/fetch/sources/violation-list-fetch.service.ts',
    trigger: '定时',
    endpoints: ['POST /api/fetch/violation-list', 'POST /api/fetch/violation-range'],
    dependsOn: 'aeolus',
    storage: ['PG violation'],
    linked: ['违规处罚看板', '考核看板'],
    params: [
      'start_ms / end_ms：毫秒时间窗（必填，按北京时间逐日切窗口）',
      'team_ids：风神站点 ID，逗号分隔或数字数组；下推上游按站点过滤',
      'rider：骑手 ID 或姓名，下推上游',
      'page_no / page_size：单页查询参数（violation-list 默认 1/10；violation-range 默认 200）',
    ],
    notes: '字段映射与 CSV 导出共用 @aeolus/shared 公共字典的违规区块，行归一后按违规编号去重。\n整段全量先逐日切开；单日总量超 9000 且无下推时再按 4 时段切片，避免上游跨度/翻页上限。\n限流走 AIMD + 指数退避；会话失效强制重登后重试。每日 03:00 回补任务写入历史表 violation。',
  },
  {
    id: 'attendance',
    name: '实时考勤取数',
    desc: '按站点与时间点拉取在线/考勤快照，标准达成链路按站调用。',
    service: 'AttendanceFetchService',
    file: 'apps/api/src/infra/fetch/sources/attendance-fetch.service.ts',
    trigger: '内部调用',
    endpoints: ['POST /api/fetch/attendance-raw'],
    dependsOn: 'aeolus',
    storage: ['runtime/raw/att_*'],
    linked: ['标准达成'],
    rawKinds: ['att'],
  },
  {
    id: 'schedule',
    name: '排班统计取数',
    desc: '按站点与日期拉取排班目标数据，标准达成链路按站调用。',
    service: 'ScheduleFetchService',
    file: 'apps/api/src/infra/fetch/sources/schedule-fetch.service.ts',
    trigger: '内部调用',
    endpoints: ['POST /api/fetch/sched-raw'],
    dependsOn: 'aeolus',
    storage: ['runtime/raw/sched_*'],
    linked: ['标准达成'],
    rawKinds: ['sched'],
  },
  {
    id: 'schedule-export',
    name: '排班统计导出取数',
    desc: '多站导出排班统计 xlsx，解析为站×日×时段排班满足率，供排班出勤「预排班」tab。',
    service: 'ScheduleExportFetchService',
    file: 'apps/api/src/infra/fetch/sources/schedule-export.service.ts',
    trigger: '内部调用',
    endpoints: ['POST /api/fetch/sched-export'],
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
    trigger: '任务管线',
    endpoints: ['POST /api/run（task_id=task_board）'],
    dependsOn: 'aeolus',
    storage: ['runtime/jobs/board/out/task_list_raw.json'],
    linked: ['任务中心'],
    tasks: ['task_board'],
  },
  {
    id: 'contact-im',
    name: 'IM 电联取数',
    desc: '从 Quark/FBI 报表拉取电联与 IM 回复明细，直接返回看板所需行列结构。',
    service: 'ContactImFetchService',
    file: 'apps/api/src/infra/fetch/sources/contact-im-fetch.service.ts',
    trigger: '手动',
    endpoints: ['POST /api/fetch/contact-im'],
    dependsOn: 'quark',
    storage: [],
    linked: ['IM 电联看板'],
    notes: '报表 ID 473269 / 数据集 77667002，依赖 Quark DA cookie。',
  },
  {
    id: 'teams',
    name: '风神站点目录',
    desc: '拉取全量站点目录并落盘，5 分钟缓存；风神不可达时回落本地缓存，前端与 Python 共用。',
    service: 'TeamsFetchService',
    file: 'apps/api/src/infra/fetch/sources/teams-fetch.service.ts',
    trigger: '内部调用',
    endpoints: ['GET /api/fetch/teams', 'GET /api/teams'],
    dependsOn: 'aeolus',
    storage: ['runtime/teams.json'],
    linked: ['站点配置', '各看板站点选择器', 'Python 计算侧'],
    notes: '?force=1 可跳过缓存强制重取。',
  },
  {
    id: 'assessment-delivery',
    name: '考核运单取数',
    desc: '考核看板专用的实时/历史运单取数，支持手动刷新、自动刷新与每日 04:00 历史回补。',
    service: 'AssessmentDeliveryFetchService',
    file: 'apps/api/src/modules/assessment/assessment-delivery-fetch.service.ts',
    trigger: '自动',
    endpoints: ['POST /api/assessment-fetch/delivery', 'POST /api/assessment-fetch/backfill-history'],
    dependsOn: 'aeolus',
    storage: ['PG delivery_realtime', 'PG assessment_backfill_state'],
    linked: ['考核看板'],
    notes: '手动刷新只写实时表；历史读 delivery_history（运单明细看板每日滚动回补），考核侧只检查水位。',
  },
  {
    id: 'assessment-violation',
    name: '考核违规取数',
    desc: '考核看板专用的实时/历史违规取数，支持手动刷新、自动刷新与每日 04:00 历史回补。',
    service: 'AssessmentViolationFetchService',
    file: 'apps/api/src/modules/assessment/assessment-violation-fetch.service.ts',
    trigger: '自动',
    endpoints: ['POST /api/assessment-fetch/violation', 'POST /api/assessment-fetch/backfill-history'],
    dependsOn: 'aeolus',
    storage: ['PG violation_realtime', 'PG violation', 'PG assessment_backfill_state'],
    linked: ['考核看板'],
    notes: '历史回补走 UPSERT（upsertViolationDay），幂等。',
  },
  {
    id: 'visit',
    name: '商家拜访取数',
    desc: '拉取考核口径的商家拜访/回访记录，自动取数时尽力而为调用。',
    service: 'VisitFetchService',
    file: 'apps/api/src/modules/assessment/visit-fetch.service.ts',
    trigger: '自动',
    endpoints: ['POST /api/assessment-fetch/visit'],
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
    trigger: '手动',
    endpoints: ['POST /api/delivery-timeout/refresh'],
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
    trigger: '任务管线',
    endpoints: ['POST /api/notify/station-managers/resolve（手动解析入口）'],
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
    trigger: '任务管线',
    endpoints: ['POST /api/run（task_id=orange_storm / orange_storm_appeal）'],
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
    trigger: '任务管线',
    endpoints: ['POST /api/run（task_id=rule_doc）'],
    dependsOn: 'aeolus',
    storage: ['runtime/jobs/ruledoc/out/rule_doc_*'],
    linked: ['任务中心'],
    tasks: ['rule_doc'],
  },
  {
    id: 'equipment',
    name: '装备点亮取数',
    desc: '拉取骑手装备数据并生成点亮/未点亮 CSV，供通知链路使用。',
    service: 'EquipmentFetchService',
    file: 'apps/api/src/infra/fetch/sources/equipment-fetch.service.ts',
    trigger: '任务管线',
    endpoints: ['POST /api/run（task_id=task_equipment）'],
    dependsOn: 'aeolus',
    storage: ['runtime/jobs/equipment/out/rider_equipment_*'],
    linked: ['任务中心'],
    tasks: ['task_equipment'],
  },
];
