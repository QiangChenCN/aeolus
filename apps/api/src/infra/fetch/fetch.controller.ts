import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { requestAllowedTeamIds } from '../../common/perm-request.util.js';
import { UpstreamFetchGateService } from '../../common/upstream-fetch-gate.service.js';
import { AuthService } from '../../modules/auth/auth.service.js';
import { DataPermService } from '../../modules/auth/data-perm.service.js';
import { FetchCoordinatorService } from './coordinator/fetch-coordinator.service.js';
import { DeliveryFetchService } from './sources/delivery-fetch.service.js';
import { KPI_EXPORT_TABS, KpiPerfExportService } from './sources/kpi-perf-export.service.js';
import { RefreshAllService } from './runners/refresh-all.service.js';
import { TIME_FIELD, DeliveryQueryService } from './sources/delivery-query.service.js';
import { QuarkCredsService } from './creds/quark-creds.service.js';
import { TeamsFetchService } from './sources/teams-fetch.service.js';
import { ContactImFetchService } from './sources/contact-im-fetch.service.js';
import { AttendanceFetchService } from './sources/attendance-fetch.service.js';
import {
  ExamineStatisticsQueryService,
  ExamineStatisticsExportService,
} from './sources/attendance-statistic-fetch.service.js';
import { RealtimeAttendanceExportService } from './sources/realtime-attendance-export.service.js';
import { AeolusCookieService } from './creds/aeolus-cookie.service.js';
import { AeolusCredentialsService } from './creds/aeolus-credentials.service.js';
import { ScheduleFetchService } from './sources/schedule-fetch.service.js';
import { ScheduleExportFetchService } from './sources/schedule-export.service.js';
import { ViolationFetchService } from './sources/violation-fetch.service.js';
import { ViolationListFetchService } from './sources/violation-list-fetch.service.js';
import { ViolationStoreService } from './storage/violation-store.service.js';
import { RealtimeStoreService } from './storage/realtime-store.service.js';
import { ViolationSchedulerService } from './runners/violation-scheduler.service.js';
import { DELIVERY_COLUMNS, normalizeOrderRow } from '../../modules/delivery/delivery-normalize.js';
import { todayYmd } from '../../common/date.util.js';
import {
  AttendanceRealtimeStoreService,
  buildAttendancePayload,
} from './storage/attendance-realtime-store.service.js';
import { RawCacheService } from './storage/raw-cache.service.js';
import { normalizeViolationRow } from '@aeolus/shared';
import { decodeCsvBytes } from '../../common/csv.js';
import { parseScheduleXlsx } from '../../common/schedule-xlsx-parse.js';
import { parseContactImReport } from '../../common/quark-report-parse.js';

/** YYYY-MM-DD 日期校验（上游出勤统计按日粒度）。 */
function isYmd(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/** 北京时间（UTC+8）某天的 [00:00:00.000, 23:59:59.999] 毫秒区间。 */
function dayRangeMs(date: string): [number, number] {
  return [Date.parse(`${date}T00:00:00.000+08:00`), Date.parse(`${date}T23:59:59.999+08:00`)];
}

@Controller('api/fetch')
export class FetchController {
  private readonly logger = new Logger(FetchController.name);

  constructor(
    private readonly orders: DeliveryFetchService,
    private readonly kpiPerfExport: KpiPerfExportService,
    private readonly refreshAll: RefreshAllService,
    private readonly quark: QuarkCredsService,
    private readonly teams: TeamsFetchService,
    private readonly attendance: AttendanceFetchService,
    private readonly examineStatQuery: ExamineStatisticsQueryService,
    private readonly examineStatExport: ExamineStatisticsExportService,
    private readonly realtimeAttendanceExport: RealtimeAttendanceExportService,
    private readonly attStore: AttendanceRealtimeStoreService,
    private readonly raw: RawCacheService,
    private readonly aeolusCookie: AeolusCookieService,
    private readonly aeolusCreds: AeolusCredentialsService,
    private readonly schedule: ScheduleFetchService,
    private readonly scheduleExport: ScheduleExportFetchService,
    private readonly violation: ViolationFetchService,
    private readonly violationListSvc: ViolationListFetchService,
    private readonly violationStore: ViolationStoreService,
    private readonly realtimeStore: RealtimeStoreService,
    private readonly violationScheduler: ViolationSchedulerService,
    private readonly contactImSvc: ContactImFetchService,
    private readonly querySvc: DeliveryQueryService,
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly coordinator: FetchCoordinatorService,
    private readonly gate: UpstreamFetchGateService,
  ) {}

  /** 当前请求可见的站点集合；null 表示不受限（管理员/系统）。 */
  private allowed(req: Request): Set<string> | null {
    return requestAllowedTeamIds(this.auth, this.dataPerm, req);
  }

  /** 按数据权限裁剪调用方传入的站点；越界直接拒绝，避免原生端点绕过 x-scope。 */
  private scopedTeams(raw: string | Array<string | number> | undefined, req: Request): string[] | undefined {
    if (raw == null || raw === '') return undefined;
    const ids = (Array.isArray(raw) ? raw : String(raw).split(','))
      .map(String)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!ids.length) return undefined;
    const allowed = this.allowed(req);
    if (!allowed) return ids;
    const kept = ids.filter((id) => allowed.has(id));
    if (!kept.length) {
      throw new ForbiddenException({
        code: 'DATA_SCOPE_DENIED',
        error: '所选站点均不在你的数据权限范围内',
      });
    }
    return kept;
  }

  private scopedTeam(raw: string | number | undefined, req: Request): string | undefined {
    if (raw == null || raw === '') return undefined;
    return this.scopedTeams([String(raw)], req)?.[0];
  }

  /**
   * Quark DA cookie 缓存状态（只读探针）。
   * 原属 Python `server.py::_check_quark_cookie` + `quark_sdk.creds`，现由 Nest 独占。
   */
  @RequirePerm('view')
  @Get('quark/status')
  async quarkStatus() {
    return { ok: true, ...(await this.quark.cacheStatus()) };
  }

  /**
   * 全量站点目录（原 Python `get_data/teams.py` + `server.py::_fetch_all_teams`）。
   *
   * 两个消费者，共用本服务这一份 5 分钟缓存（避免两侧各存一份、各打一次 xtop）：
   *   · Python 计算侧回调 —— `compute_service/handlers.py::_fetch_all_teams`；
   *   · 前端 `GET /api/teams`（由 `TeamsModule` 提供，叠加数据权限过滤后再下发）。
   *
   * 风神失败/返回空时 `source=fallback` 并附带兜底三站，绝不让选择器空白。
   * `?force=1` 跳过缓存强制重取（排查用）。
   */
  @RequirePerm('view')
  @Get('teams')
  teamsAll(@Query('force') force?: string) {
    return this.teams.fetchAll(force === '1' || force === 'true');
  }

  /**
   * 运单明细导出（**纯取数**）：cookie 探活 → 三段式异步导出 → 直接吐上游 xlsx 原文。
   *
   * 连接器只负责取数，因此本端点的响应体就是上游那份 xlsx 文件本身
   * （Content-Type: xlsx，Content-Disposition: attachment），
   * **不做解析、不做字段映射**；要行请自行解析该文件。
   *
   * 查询参数：
   *   ?date=YYYY-MM-DD        北京时间某天全天（缺省今天）
   *   &start_ms=&end_ms=      任意毫秒时间窗（给了就覆盖 date）
   *   &team_ids=1,2,3         风神站点 ID，逗号分隔；不传=全站（按上游 teamIds 下推）
   *   &time_field=trackingFinish|trackingCreated|platformBooked
   *   &force=1                跳过协调器快照缓存
   */
  @RequirePerm('view')
  @Get('orders')
  async fetchOrders(
    @Req() req: Request,
    @Res() res: Response,
    @Query('date') date?: string,
    @Query('start_ms') startMs?: string,
    @Query('end_ms') endMs?: string,
    @Query('time_field') timeField?: string,
    @Query('team_ids') teamIds?: string,
    @Query('force') force?: string,
  ): Promise<void> {
    const d = date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const [dayStart, dayEnd] = dayRangeMs(d);
    const s = startMs != null && startMs !== '' ? Number(startMs) : dayStart;
    const e = endMs != null && endMs !== '' ? Number(endMs) : dayEnd;
    const tf = timeField || TIME_FIELD;
    const teams = this.scopedTeams(teamIds, req);
    const buf = await this.coordinator.run<Buffer>({
      key: `fetch:orders:${s}:${e}:${tf}:${(teams || []).join(',') || 'all'}`,
      scope: teams,
      ttlMs: force === '1' ? 0 : 60_000,
      fetch: () => this.orders.fetchOrders(Number(s), Number(e), tf, teams),
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="orders_${d}.xlsx"`);
    res.setHeader('Content-Length', String(buf.length));
    res.end(buf);
  }

  /** 绩效考核明细三个 tab 的导出响应头（xlsx 原始字节，不做字段映射）。 */
  private async sendKpiPerfExport(
    res: Response,
    tabCode: string,
    filePrefix: string,
    b: {
      date?: string;
      start_ms?: number | string;
      end_ms?: number | string;
      plan_type?: string;
      query_param?: Record<string, unknown>;
      cookie?: string;
    } = {},
  ): Promise<void> {
    const out = await this.kpiPerfExport.exportTab({
      date: b.date,
      startMs: b.start_ms != null ? Number(b.start_ms) : undefined,
      endMs: b.end_ms != null ? Number(b.end_ms) : undefined,
      planType: b.plan_type,
      tabCode,
      queryParam: b.query_param,
      cookie: b.cookie,
    });
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filePrefix}.${out.extension}"`);
    res.setHeader('X-Export-File-Name', encodeURIComponent(`${out.fileName}.${out.extension}`));
    res.setHeader('X-Export-Days', String(out.dayCount));
    res.setHeader('X-Export-Dates', out.dates.join(','));
    res.setHeader('Content-Length', String(out.buffer.length));
    res.end(out.buffer);
  }

  /**
   * 考核运单明细导出（UB考核运单明细 tab，纯取数）：直调上游同步 exportDetail，绕开后台整理。
   * 默认窗为本月 1 号到 T-1（1 号当天退化为上月整月），按天切片、间隔 60s 后按原表头拼接。
   */
  @RequirePerm('view')
  @Post('kpi-order-export')
  async kpiOrderExport(@Res() res: Response, @Body() b: any = {}): Promise<void> {
    await this.sendKpiPerfExport(res, KPI_EXPORT_TABS.ORDER, 'kpi_order_detail', b);
  }

  /** UB日指标达成导出（纯取数）：整月可一次同步导出，超限时自动减半切片。 */
  @RequirePerm('view')
  @Post('kpi-day-data-export')
  async kpiDayDataExport(@Res() res: Response, @Body() b: any = {}): Promise<void> {
    await this.sendKpiPerfExport(res, KPI_EXPORT_TABS.DAY_DATA, 'kpi_day_data', b);
  }

  /** UB骑手日明细导出（纯取数）：默认 7 天一片、间隔 60s，超限时自动减半切片。 */
  @RequirePerm('view')
  @Post('kpi-rider-day-export')
  async kpiRiderDayExport(@Res() res: Response, @Body() b: any = {}): Promise<void> {
    await this.sendKpiPerfExport(res, KPI_EXPORT_TABS.RIDER_DAY, 'kpi_rider_day', b);
  }

  /**
   * 运单明细实时查询基座（供其他程序 / AI 调用）：按 日期/站点/骑手 实时打 queryTracking。
   *
   * GET /api/fetch/orders-query
   *   ?date=YYYY-MM-DD        日期（默认北京时间今天）
   *   &team_ids=1,2,3         风神站点 ID，逗号分隔；不传=全站
   *   &rider=骑手ID或姓名      骑手下推（knightInfo）；不传=不限
   *   &time_field=trackingFinish|trackingCreated|platformBooked
   *
   * 返回 {ok, date, time_field, team_ids, rider, total, rows, columns,
   *       elapsed_sec, truncated}。rows 为归一化后的运单明细行（与
   * /api/delivery/orders 同构），columns 为列定义；不落盘。
   * 站点/骑手均下推到上游，通常只命中少量页；全站且无骑手的大单量日会按 4 时段切片。
   *
   * ⚠️ 上游 queryTracking 有**按分钟计费的大页配额**：pageSize=50 的翻页请求在配额
   * 耗尽时被拒（REQUEST_TOO_FREQUENT /「请求太频繁」），而 pageSize=1 的探活仍放行。
   * 失败时按本控制器惯例返回 {ok:false, error:<上游真实文案>}，便于调用方区分
   * 「限流」与「会话失效」——不要只看 HTTP 码。
   */
  @RequirePerm('view')
  @Get('orders-query')
  async ordersQuery(
    @Req() req: Request,
    @Query('date') date?: string,
    @Query('time_field') timeField?: string,
    @Query('team_ids') teamIds?: string,
    @Query('rider') rider?: string,
    @Query('force') force?: string,
  ) {
    const teams = this.scopedTeams(teamIds, req);
    try {
      const result = await this.coordinator.run({
        key: `fetch:orders-query:${date || ''}:${timeField || ''}:${(teams || []).join(',')}:${rider || ''}`,
        scope: teams,
        ttlMs: force === '1' ? 0 : 30_000,
        fetch: () => this.querySvc.queryOrders({ date, timeField, teamIds: teams, rider }),
      });
      return {
        ...result,
        // 连接器只取数（上游原始行）；展示列投影由调用方（这里）做。
        rows: result.rows.map(normalizeOrderRow),
        columns: DELIVERY_COLUMNS.map((c) => ({ key: c.key, label: c.label, kind: c.kind })),
      };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 刷新「阶段 0」：按 teams 指定站点导出运单 → 覆盖写 PG `delivery_realtime`（唯一落点）。
   * 日常上游取数已由后台固定周期同步统一负责，本端点仅作手动诊断/回填。
   */
  @RequirePerm('view')
  @Post('refresh-orders')
  async refreshOrders(@Req() req: Request, @Body() b: { teams?: string[]; date?: string }) {
    const d = b.date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const teams = this.scopedTeams(b.teams || [], req) || [];
    if (!teams.length) return { ok: false, error: 'teams 不能为空' };
    const t0 = Date.now();
    const r = await this.refreshAll.refreshOrders(teams, d);
    return { ...r, date: d, elapsed_sec: Math.round((Date.now() - t0) / 100) / 10 };
  }

  // ───────────── 阶段 1+ 三路取数（考勤 / 排班 / 违规 CSV）─────────────
  // 统一返回扁平 {ok, ...}；失败时透出 `code`。风神会话失效判定与强制重登
  // 由 Nest 侧 AeolusCookieService 负责，Python 计算侧只消费结果。

  /** 单站实时考勤原始 JSON（原 `get_data/attendance.py::fetch_team`）。 */
  @RequirePerm('view')
  @Post('attendance-raw')
  async attendanceRaw(
    @Req() req: Request,
    @Body() b: { team_id?: string | number; time_code?: string | number; cookie?: string },
  ) {
    if (b?.team_id == null || b?.time_code == null) {
      return { ok: false, error: 'team_id / time_code 必填' };
    }
    try {
      const raw = await this.attendance.fetchTeam(this.scopedTeam(b.team_id, req)!, b.time_code, b.cookie);
      return { ok: true, raw };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 单站实时考勤：取数 + 清空重写 `attendance_realtime`（排班出勤看板刷新链路）。
   *
   * 返回值在原 `raw` 之外只追加落库元信息，Python 转发层仍按 `raw` 取原始 JSON，
   * 调用方无需改解析；快照表与标准达成刷新共用同一份形状，避免多端口径漂移。
   */
  @RequirePerm('view')
  @Post('attendance-snapshot')
  async attendanceSnapshot(
    @Req() req: Request,
    @Body()
    b: {
      team_id?: string | number;
      time_code?: string | number;
      date?: string;
      cookie?: string;
    },
  ) {
    if (b?.team_id == null || b?.time_code == null) {
      return { ok: false, error: 'team_id / time_code 必填' };
    }
    const team = this.scopedTeam(b.team_id, req);
    if (!team) return { ok: false, error: '缺少 team_id' };
    const date = String(b.date || todayYmd());
    try {
      const raw = await this.attendance.fetchTeam(team, b.time_code, b.cookie);
      const payload = buildAttendancePayload(raw, b.time_code);
      const saved = await this.attStore.replaceSnapshot(team, date, payload);
      if (saved) await this.raw.invalidateResults([team], date);
      return {
        ok: true,
        raw,
        saved,
        date,
        tc: payload.tc,
        rows: payload.rows.length,
      };
    } catch (e) {
      return this.fail(e);
    }
  }

  /** 单站排班统计（按天列表，原 `get_data/schedule_statistics.py::query`）。 */
  @RequirePerm('view')
  @Post('sched-raw')
  async schedRaw(
    @Req() req: Request,
    @Body() b: { team_id?: string | number; start?: string; end?: string; cookie?: string },
  ) {
    if (b?.team_id == null || !b?.start || !b?.end) {
      return { ok: false, error: 'team_id / start / end 必填' };
    }
    try {
      const rows = await this.schedule.query(this.scopedTeam(b.team_id, req)!, b.start, b.end, 8, b.cookie);
      return { ok: true, rows };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 排班统计导出（预排班看板）：多站 team_ids + start/end → 各时段排班满足率行。
   * 三段式取数（触发导出 → OSS 下载 xlsx）由 ScheduleExportFetchService 承担（只取数）；
   * xlsx → 排班统计行的解析在本端点（调用方）做。
   */
  @RequirePerm('view')
  @Post('sched-export')
  async schedExport(
    @Req() req: Request,
    @Body() b: { team_ids?: Array<string | number>; team_id?: string | number; start?: string; end?: string; cookie?: string },
  ) {
    const ids = this.scopedTeams(
      b?.team_ids?.length ? b.team_ids : b?.team_id != null ? [b.team_id] : [],
      req,
    ) || [];
    if (!ids.length || !b?.start || !b?.end) {
      return { ok: false, error: 'team_ids（或 team_id）/ start / end 必填' };
    }
    const start = b.start;
    const end = b.end;
    const cookie = b.cookie;
    try {
      const out = await this.gate.runExclusive('fetch:sched-export', async () => {
        const raw = await this.scheduleExport.fetchStats(ids, start, end, cookie);
        const r = parseScheduleXlsx(raw.buf, raw.fileUrl);
        return { ok: true, rows: r.rows, periods: r.periods, file_url: r.file_url };
      });
      return out || { ok: false, error: '上游取数繁忙（后台同步或日补在途），请稍后重试' };
    } catch (e) {
      return this.fail(e);
    }
  }

  /** 违规处罚 CSV（原始字节取回后由调用方按 GBK 解码），返回 `{text, file_url}`。 */
  @RequirePerm('view')
  @Post('violation-csv')
  async violationCsv(@Body() b: { start_ms?: number; end_ms?: number; cookie?: string }) {
    if (b?.start_ms == null || b?.end_ms == null) {
      return { ok: false, error: 'start_ms / end_ms 必填' };
    }
    try {
      const r = await this.violation.downloadCsv(Number(b.start_ms), Number(b.end_ms), b.cookie);
      return { ok: true, text: decodeCsvBytes(r.buf), file_url: r.fileUrl };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 违规处罚明细列表（风神 queryList，分页 JSON；区别于 violation-csv 的 CSV 导出）。
   * 入参：start_ms / end_ms（毫秒区间，必填）、page_no（默认1）、page_size（默认10）、cookie（可选）。
   * 返回上游 result（含 data 列表与分页信息），由调用方解析具体字段。
   */
  @RequirePerm('view')
  @Post('violation-list')
  async violationList(
    @Req() req: Request,
    @Body()
    b: {
      start_ms?: number;
      end_ms?: number;
      page_no?: number;
      page_size?: number;
      cookie?: string;
      team_ids?: string | number[];
      rider?: string;
    },
  ) {
    if (b?.start_ms == null || b?.end_ms == null) {
      return { ok: false, error: 'start_ms / end_ms 必填' };
    }
    try {
      const teams = this.scopedTeams(b.team_ids, req);
      const result = await this.coordinator.run({
        key: `fetch:violation-list:${b.start_ms}:${b.end_ms}:${b.page_no ?? 1}:${b.page_size ?? 10}:${(teams || []).join(',')}:${b.rider || ''}`,
        scope: teams,
        ttlMs: 30_000,
        fetch: () => this.violationListSvc.queryList(
          Number(b.start_ms),
          Number(b.end_ms),
          Number(b.page_no ?? 1),
          Number(b.page_size ?? 10),
          b.cookie,
          { teamIds: teams, rider: b.rider },
        ),
      });
      return { ok: true, result };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 强制重新登录风神 SSO：运维手动复位登录态。
   *
   * 取数链内的会话自愈由 AeolusCookieService 自己完成；本端点供人工/外部强制重登，
   * 返回新 cookie，要求机器令牌。
   */
  @RequirePerm('view')
  @Post('aeolus-relogin')
  async aeolusRelogin() {
    try {
      const cookie = await this.aeolusCookie.relogin();
      return { ok: true, cookie, len: cookie.length };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 风神登录凭据（系统设置「风神设置」维护）。GET 返回脱敏快照（账号脱敏 + 是否设密码），
   * 明文密码永不外泄；POST 保存（账号必填，密码留空 = 沿用原值）。落盘到
   * `apps/api/runtime/aeolus_sdk/credentials.json`（与 AeolusLoginService 读取路径一致）。
   */
  @RequirePerm('admin:aeolus')
  @Get('settings/aeolus')
  aeolusCredsGet() {
    return this.aeolusCreds.masked();
  }
  @RequirePerm('admin:aeolus')
  @Post('settings/aeolus')
  aeolusCredsSave(@Body() b: { account?: unknown; password?: unknown }) {
    return this.aeolusCreds.save(b || {});
  }

  /**
   * 风神凭据验证（系统设置「风神设置」→ 验证）：用当前已保存的凭据跑一遍**完整 SSO 登录**，
   * 并对拿到的 cookie 打 validToken 探针，确认「这套账号密码现在能取出可用 cookie」。
   *
   * body 可选传 `{account, password}` 做**试登验证**（不落盘，用于保存前先验）；不传则使用
   * 已保存凭据，验证通过会把新 cookie 落盘并刷新进程内缓存，取数链无需再登一次。
   */
  @RequirePerm('admin:aeolus')
  @Post('settings/aeolus/test')
  async aeolusCredsTest(@Body() b: { account?: unknown; password?: unknown }) {
    return this.aeolusCookie.verify({
      account: typeof b?.account === 'string' ? b.account.trim() : '',
      password: typeof b?.password === 'string' ? b.password : '',
    });
  }

  /**
   * 风神 MFA 二次验证：上游对服务器出口要求验证码时，`settings/aeolus/test` 会返回
   * `need_mfa=true` 与 `mfa_session_id`；管理员在弹窗输入验证码后调本接口，后端沿用同一
   * SSO 会话完成 MFA 与票据交接，成功后 cookie 落盘供取数复用。
   */
  /** 发送/重发 MFA 验证码（上游需点击「获取验证码」POST send_mfa_sms_code.json 才发短信）。 */
  @RequirePerm('admin:aeolus')
  @Post('settings/aeolus/mfa/send-code')
  async aeolusMfaSendCode(
    @Body() b: { sessionId?: unknown; authnType?: unknown },
  ) {
    return this.aeolusCookie.sendMfaCode(
      typeof b?.sessionId === 'string' ? b.sessionId.trim() : '',
      b?.authnType,
    );
  }

  @RequirePerm('admin:aeolus')
  @Post('settings/aeolus/mfa/verify')
  async aeolusMfaVerify(
    @Body() b: { sessionId?: unknown; authnType?: unknown; verifyCode?: unknown },
  ) {
    return this.aeolusCookie.verifyMfa(
      typeof b?.sessionId === 'string' ? b.sessionId.trim() : '',
      { authnType: b?.authnType, verifyCode: b?.verifyCode },
    );
  }

  /**
   * 退出风神登录态（系统设置「账号设置」→ 退出登录）。只清除本地 SSO cookie 会话，
   * 不删除账号密码；下次取数会自动用已保存凭据重登。
   */
  @RequirePerm('admin:aeolus')
  @Post('settings/aeolus/logout')
  aeolusLogout() {
    return this.aeolusCookie.logout();
  }

  /**
   * 违规处罚明细·整段区间全量（自动翻页）。入参：start_ms / end_ms（必填）、page_size（默认200）。
   * 返回 `{total, rows}`，rows 为上游列表项的拼接（不做字段约定，前端按实际字段渲染）。
   */
  @RequirePerm('view')
  @Post('violation-range')
  async violationRange(
    @Req() req: Request,
    @Body()
    b: {
      start_ms?: number;
      end_ms?: number;
      page_size?: number;
      cookie?: string;
      team_ids?: string | number[];
      rider?: string;
    },
  ) {
    if (b?.start_ms == null || b?.end_ms == null) {
      return { ok: false, error: 'start_ms / end_ms 必填' };
    }
    try {
      const teams = this.scopedTeams(b.team_ids, req);
      const r = await this.coordinator.runScoped<
        { total: number; rows: Record<string, unknown>[] },
        { total: number; rows: Record<string, unknown>[] }
      >({
        key: `fetch:violation-range:${b.start_ms}:${b.end_ms}:${b.page_size ?? 200}:${b.rider || ''}`,
        scope: teams,
        ttlMs: 60_000,
        coalesceMs: 200,
        fetch: (union) => this.violationListSvc.queryRange(
          Number(b.start_ms),
          Number(b.end_ms),
          Number(b.page_size ?? 200),
          b.cookie,
          { teamIds: union, rider: b.rider },
        ),
        rowsOf: (result) => result.rows.map(normalizeViolationRow),
        teamOf: (row) => {
          const v = row as Record<string, unknown>;
          const id = v['teamId'] ?? v['team_id'] ?? v['team'] ?? v['团队ID'];
          return id == null || id === '' ? undefined : String(id);
        },
        project: (result, rows) => ({
          ...result,
          rows: rows as Record<string, unknown>[],
          total: rows.length,
        }),
      });
      return { ok: true, total: r.total, rows: r.rows };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 实时看板刷新落盘：将一批违规明细写入 PG 表 `violation_realtime`
   * （按日期分桶、按 violationOrderId 去重覆盖），与历史表 `violation` 互不影响。
   */
  @RequirePerm('view')
  @Post('violation-save')
  async violationSave(@Body() b: { rows?: Record<string, any>[] }) {
    try {
      const n = await this.realtimeStore.upsertRows(b?.rows || []);
      return { ok: true, saved: n };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 实时看板读取已落盘数据：按日期区间 [start, end]（YYYY-MM-DD）从 PG 表 `violation_realtime` 读取，不再请求风神。
   */
  @RequirePerm('view')
  @Post('violation-range-db')
  async violationRangeDb(@Body() b: { start?: string; end?: string }) {
    if (!b?.start || !b?.end) return { ok: false, error: 'start / end 必填（YYYY-MM-DD）' };
    try {
      const rows = await this.realtimeStore.getRange(b.start, b.end);
      const fetchedAt = await this.realtimeStore.lastFetchedAt(b.start, b.end);
      return {
        ok: true,
        total: rows.length,
        rows,
        fetchedAt,
      };
    } catch (e) {
      return this.fail(e);
    }
  }

  /** 按月（YYYY-MM）读取已落库的违规明细（月累计看板数据源）。 */
  @RequirePerm('view')
  @Get('violation-month')
  async violationMonth(@Query('month') month: string) {
    if (!month) return { ok: false, error: 'month 必填（YYYY-MM）' };
    const rows = await this.violationStore.getMonth(month);
    return { ok: true, month, total: rows.length, rows };
  }

  /**
   * 月累计看板：按日期区间 [start, end]（YYYY-MM-DD，含两端）读取已落库违规明细。
   * 配合前端「日期范围」选择器（含快捷选项）使用，替代原先的按月查询。
   */
  @RequirePerm('view')
  @Post('violation-month-range')
  async violationMonthRange(@Body() b: { start?: string; end?: string }) {
    if (!b?.start || !b?.end) return { ok: false, error: 'start / end 必填（YYYY-MM-DD）' };
    const rows = await this.violationStore.getRange(b.start, b.end);
    const days = await this.violationStore.dayCountRange(b.start, b.end);
    return { ok: true, start: b.start, end: b.end, total: rows.length, days, rows };
  }

  /** 按天（YYYY-MM-DD）读取已落库的违规明细。 */
  @RequirePerm('view')
  @Get('violation-day')
  async violationDay(@Query('date') date: string) {
    if (!date) return { ok: false, error: 'date 必填（YYYY-MM-DD）' };
    const rows = await this.violationStore.getDay(date);
    return { ok: true, date, total: rows.length, rows };
  }

  /**
   * 电联 & IM 回复看板取数（Quark/FBI 报表 473269，透视表）。
   * 入参：startDate / endDate（YYYY-MM-DD，必填）、region（大区数组，可选，默认全部）。
   * 凭证（DA cookie / 三件套 token）由 QuarkCredsService 自动兑换，本端点只负责取数 + 透出。
   */
  @RequirePerm('view')
  @Post('contact-im')
  async contactIm(
    @Body() b: { startDate?: string; endDate?: string; region?: string[] },
  ) {
    if (!b?.startDate || !b?.endDate) {
      return { ok: false, error: 'startDate / endDate 必填（YYYY-MM-DD）' };
    }
    try {
      const raw = await this.coordinator.run({
        key: `fetch:contact-im:${b.startDate}:${b.endDate}:${(b.region || []).join(',')}`,
        ttlMs: 60_000,
        fetch: () => this.contactImSvc.fetchRaw({
          startDate: b.startDate!,
          endDate: b.endDate!,
          region: Array.isArray(b.region) ? b.region : [],
        }),
      });
      // 连接器只取数（原始响应体）；透视表展开由调用方做。
      const view = parseContactImReport(raw);
      return {
        ok: true,
        shape: view.shape,
        headers: view.headers,
        rows: view.rows,
        labels: view.labels,
        raw: view.raw,
      };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 出勤统计查询（风神「出勤统计」页统计表，连接器只取数）：
   * 单站 team_id + start_date / end_date（YYYY-MM-DD）→ 上游原始响应 raw 与 result.data。
   * data = { knightStatisticList, updateTime }，不落盘、不做字段映射。
   */
  @RequirePerm('view')
  @Post('attendance-statistic-query')
  async attendanceStatisticQuery(
    @Req() req: Request,
    @Body()
    b: {
      team_id?: string | number;
      start_date?: string;
      end_date?: string;
      cookie?: string;
    },
  ) {
    if (b?.team_id == null || !isYmd(b?.start_date) || !isYmd(b?.end_date)) {
      return { ok: false, error: 'team_id / start_date / end_date（YYYY-MM-DD）必填' };
    }
    if (b.start_date > b.end_date) {
      return { ok: false, error: 'start_date 不能晚于 end_date' };
    }
    try {
      const team = this.scopedTeam(b.team_id, req)!;
      const raw = await this.examineStatQuery.query(team, b.start_date, b.end_date, b.cookie);
      return {
        ok: true,
        team_id: team,
        start_date: b.start_date,
        end_date: b.end_date,
        raw,
        data: raw?.result?.data,
      };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 出勤统计导出（风神「出勤统计」页「导出统计数据」，连接器只取数）：
   * team_ids（或 team_id）+ start_date / end_date → 触发上游异步导出，
   * 默认返回 OSS 签名 xlsx 链接 `{ok, url, file_url}`；传 download=1 时直接返回 xlsx 原始字节。
   */
  @RequirePerm('view')
  @Post('attendance-statistic-export')
  async attendanceStatisticExport(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body()
    b: {
      team_ids?: Array<string | number>;
      team_id?: string | number;
      start_date?: string;
      end_date?: string;
      download?: boolean | string;
      cookie?: string;
    },
  ) {
    const ids = this.scopedTeams(
      b?.team_ids?.length ? b.team_ids : b?.team_id != null ? [b.team_id] : [],
      req,
    );
    if (!ids?.length || !isYmd(b?.start_date) || !isYmd(b?.end_date)) {
      return { ok: false, error: 'team_ids（或 team_id）/ start_date / end_date（YYYY-MM-DD）必填' };
    }
    if (b.start_date > b.end_date) {
      return { ok: false, error: 'start_date 不能晚于 end_date' };
    }
    const download = b.download === true || b.download === '1' || b.download === 'true';
    try {
      const url = await this.examineStatExport.trigger(ids, b.start_date, b.end_date, b.cookie);
      if (!download) return { ok: true, url, file_url: url };
      const buf = await this.examineStatExport.download(url);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="attendance_statistic_${b.start_date}_${b.end_date}.xlsx"`,
      );
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('X-Download-Url', url);
      res.end(buf);
      return;
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 实时考勤查询（风神「实时考勤」页，连接器只取数）：
   * 单站 team_id + time_code → 同时返回汇总指标 statistics（queryAttendanceStatistics）
   * 与骑手实时考勤原始列表 raw / data（listAttendance），不落盘。
   */
  @RequirePerm('view')
  @Post('attendance-query')
  async attendanceQuery(
    @Req() req: Request,
    @Body()
    b: {
      team_id?: string | number;
      time_code?: string | number;
      shifted_offline?: number;
      cookie?: string;
    },
  ) {
    if (b?.team_id == null || b?.time_code == null) {
      return { ok: false, error: 'team_id / time_code 必填' };
    }
    try {
      const team = this.scopedTeam(b.team_id, req)!;
      const [raw, stats] = await Promise.all([
        this.attendance.fetchTeam(team, b.time_code, b.cookie, Number(b.shifted_offline || 0)),
        this.attendance.queryStatistics(team, b.cookie),
      ]);
      return {
        ok: true,
        team_id: team,
        time_code: String(b.time_code),
        raw,
        data: raw?.result?.data,
        statistics: stats?.result?.data,
      };
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 实时考勤导出（风神「实时考勤」页「导出考勤表」，连接器只取数）：
   * team_ids（或 team_id）→ 触发上游异步导出，默认返回 OSS 签名 xlsx 链接
   * `{ok, url, file_url}`；传 download=1 时直接返回 xlsx 原始字节。
   */
  @RequirePerm('view')
  @Post('attendance-export')
  async attendanceExport(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Body()
    b: {
      team_ids?: Array<string | number>;
      team_id?: string | number;
      download?: boolean | string;
      cookie?: string;
    },
  ) {
    const ids = this.scopedTeams(
      b?.team_ids?.length ? b.team_ids : b?.team_id != null ? [b.team_id] : [],
      req,
    );
    if (!ids?.length) {
      return { ok: false, error: 'team_ids（或 team_id）必填' };
    }
    const download = b.download === true || b.download === '1' || b.download === 'true';
    try {
      const url = await this.realtimeAttendanceExport.trigger(ids, b.cookie);
      if (!download) return { ok: true, url, file_url: url };
      const buf = await this.realtimeAttendanceExport.download(url);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', 'attachment; filename="realtime_attendance.xlsx"');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('X-Download-Url', url);
      res.end(buf);
      return;
    } catch (e) {
      return this.fail(e);
    }
  }

  /** 统一失败包装：把异常的 `code` 透出，供 Python 判定会话失效（401/UNAUTHORIZED）。 */
  private fail(e: unknown) {
    const x = e as { code?: string; message?: string; name?: string };
    this.logger.warn(`取数回调失败：${x?.name || 'Error'} ${x?.message || ''}`);
    return {
      ok: false,
      ...(x?.code ? { code: String(x.code) } : {}),
      error: x?.message || String(e),
    };
  }
}
