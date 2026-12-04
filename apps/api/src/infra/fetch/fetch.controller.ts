import { RequirePerm } from '../../common/decorators/require-perm.decorator';
import { Body, Controller, ForbiddenException, Get, Logger, Post, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { requestAllowedTeamIds } from '../../common/perm-request.util';
import { AuthService } from '../../modules/auth/auth.service';
import { DataPermService } from '../../modules/auth/data-perm.service';
import { FetchCoordinatorService } from './coordinator/fetch-coordinator.service';
import { OrdersFetchService } from './sources/orders-fetch.service';
import { FetchPaceService } from './runners/fetch-pace.service';
import { RefreshAllService } from './runners/refresh-all.service';
import { TIME_FIELDS, TIME_FIELD, DeliveryQueryService } from './sources/delivery-query.service';
import { KnightDetailQueryService } from './sources/knight-detail-query.service';
import { QuarkCredsService } from './creds/quark-creds.service';
import { TeamsFetchService } from './sources/teams-fetch.service';
import { ContactImFetchService } from './sources/contact-im-fetch.service';
import { AttendanceFetchService } from './sources/attendance-fetch.service';
import { AeolusCookieService } from './creds/aeolus-cookie.service';
import { AeolusCredentialsService } from './creds/aeolus-credentials.service';
import { ScheduleFetchService } from './sources/schedule-fetch.service';
import { ScheduleExportFetchService } from './sources/schedule-export.service';
import { ViolationFetchService } from './sources/violation-fetch.service';
import { ViolationListFetchService } from './sources/violation-list-fetch.service';
import { ViolationStoreService } from './storage/violation-store.service';
import { RealtimeStoreService } from './storage/realtime-store.service';
import { ViolationSchedulerService } from './runners/violation-scheduler.service';
import { DELIVERY_COLUMNS } from '../../modules/delivery/delivery-normalize';

/** 北京时间（UTC+8）某天的 [00:00:00.000, 23:59:59.999] 毫秒区间。 */
function dayRangeMs(date: string): [number, number] {
  return [Date.parse(`${date}T00:00:00.000+08:00`), Date.parse(`${date}T23:59:59.999+08:00`)];
}

@Controller('api/fetch')
export class FetchController {
  private readonly logger = new Logger(FetchController.name);

  constructor(
    private readonly orders: OrdersFetchService,
    private readonly pace: FetchPaceService,
    private readonly refreshAll: RefreshAllService,
    private readonly quark: QuarkCredsService,
    private readonly teams: TeamsFetchService,
    private readonly attendance: AttendanceFetchService,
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
    private readonly knightQuerySvc: KnightDetailQueryService,
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
    private readonly coordinator: FetchCoordinatorService,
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

  /** 当前节奏状态（AIMD 下限 / 当前间隔 / 碰撞次数 / 抓取统计）。 */
  @RequirePerm('view')
  @Get('pace')
  paceStats() {
    return { ok: true, stats: this.pace.statsSnapshot() };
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
   * 拉取指定日期的运单明细（不落盘，用于验证取数链路）。
   * 可选 team_ids（逗号分隔的风神站点 ID）按站点导出；不传则全站。
   */
  @RequirePerm('view')
  @Get('orders')
  async fetchOrders(
    @Req() req: Request,
    @Query('date') date?: string,
    @Query('time_field') timeField?: string,
    @Query('team_ids') teamIds?: string,
    @Query('force') force?: string,
  ) {
    const d = date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const [startMs, endMs] = dayRangeMs(d);
    const teams = this.scopedTeams(teamIds, req);
    const key = `fetch:orders:${d}:${timeField || TIME_FIELD}:${(teams || []).join(',')}`;
    const t0 = Date.now();
    const rows = await this.coordinator.run({
      key,
      scope: teams,
      ttlMs: force === '1' ? 0 : 60_000,
      fetch: async () => {
        this.pace.statsReset();
        return this.orders.fetchOrders(startMs, endMs, timeField || TIME_FIELD, teams);
      },
    });
    const elapsed = (Date.now() - t0) / 1000;

    const byTeam: Record<string, number> = {};
    for (const r of rows) {
      const tid = String(r['teamId'] ?? r['team_id'] ?? '_unknown');
      byTeam[tid] = (byTeam[tid] || 0) + 1;
    }
    return {
      ok: true,
      date: d,
      time_field: timeField || TIME_FIELD,
      available_time_fields: TIME_FIELDS,
      rows: rows.length,
      by_team: byTeam,
      elapsed_sec: Math.round(elapsed * 10) / 10,
      stats: this.pace.statsSnapshot(),
    };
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
   *       elapsed_sec, truncated, stats}。rows 为归一化后的运单明细行（与
   * /api/delivery/orders 同构），columns 为列定义；不落盘。
   * 站点/骑手均下推到上游，通常只命中少量页；全站且无骑手的大单量日会按 4 时段切片。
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
    const result = await this.coordinator.run({
      key: `fetch:orders-query:${date || ''}:${timeField || ''}:${(teams || []).join(',')}:${rider || ''}`,
      scope: teams,
      ttlMs: force === '1' ? 0 : 30_000,
      fetch: () => this.querySvc.queryOrders({ date, timeField, teamIds: teams, rider }),
    });
    return {
      ...result,
      columns: DELIVERY_COLUMNS.map((c) => ({ key: c.key, label: c.label, kind: c.kind })),
    };
  }

  /**
   * 骑手明细查询（实时点查，不落盘）：风神 HR 接口 kunkka-svr/ehr/staff/knight/list。
   *
   * GET /api/fetch/knights-query
   *   ?page_index=1&page_size=100   分页（page_size 上限 2000）
   *   &staff_name=张三              姓名（上游 staffName）
   *   &department_id=917521130      站点 ID（上游 departmentId）
   *   &work_status=1                1=在职 / 2=离职；不传=不过滤
   *
   * 返回 {ok, total, page_index, page_size, rows, columns, elapsed_sec, stats}。
   * rows 保留上游原生英文键；columns 来自 @aeolus/shared 公共字典。
   */
  @RequirePerm('view')
  @Get('knights-query')
  async knightsQuery(
    @Req() req: Request,
    @Query('page_index') pageIndex?: string,
    @Query('page_size') pageSize?: string,
    @Query('staff_name') staffName?: string,
    @Query('department_id') departmentId?: string,
    @Query('work_status') workStatus?: string,
  ) {
    try {
      return await this.knightQuerySvc.queryKnights({
        pageIndex,
        pageSize,
        staffName,
        departmentId: this.scopedTeam(departmentId, req),
        workStatus,
      });
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 骑手明细全量查询：自动翻页 + 按 knightId 去重，不落盘。
   * 入参同 knights-query（page_index 无意义），page_size 默认 500。
   * 返回 {ok, total, upstream_total, pages, truncated, rows, columns, elapsed_sec, stats}。
   */
  @RequirePerm('view')
  @Post('knights-all')
  async knightsAll(
    @Req() req: Request,
    @Body()
    b: {
      page_size?: number;
      staff_name?: string;
      department_id?: string | number;
      work_status?: string | number;
    },
  ) {
    try {
      return await this.knightQuerySvc.queryAllKnights({
        pageSize: b?.page_size,
        staffName: b?.staff_name,
        departmentId: this.scopedTeam(b?.department_id, req),
        workStatus: b?.work_status,
      });
    } catch (e) {
      return this.fail(e);
    }
  }

  /**
   * 刷新「阶段 0」：按 teams 指定站点导出运单 → 逐站写 apps/api/runtime/raw/orders_*.json。
   * 后续阶段（sched 排班 / att 考勤 / violation 违规 / 结果计算）仍在 Python，
   * 通过保留的委托接口调用 —— 见 FetchModule 头部说明。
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

  /**
   * 只取数、不落盘，把原始行直接返回给调用方（供 Python 编排层回调）。
   * 反爬节奏/限流退避/会话重登都在本进程完成，Python 侧只负责分组落盘与聚合计算。
   * 可传 start_ms/end_ms，或只传 date（缺省今天）。
   */
  @RequirePerm('view')
  @Post('orders-raw')
  async ordersRaw(
    @Req() req: Request,
    @Body() b: {
      start_ms?: number;
      end_ms?: number;
      date?: string;
      time_field?: string;
      team_ids?: Array<string | number> | string;
    },
  ) {
    let s = b.start_ms;
    let e = b.end_ms;
    if (s == null || e == null) {
      const d = b.date || new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const [a, z] = dayRangeMs(d);
      s = a;
      e = z;
    }
    const teams = this.scopedTeams(b.team_ids, req);
    const t0 = Date.now();
    const rows = await this.coordinator.runScoped<Record<string, unknown>[], Record<string, unknown>[]>({
      key: `fetch:orders-raw:${s}:${e}:${b.time_field || TIME_FIELD}`,
      scope: teams,
      ttlMs: 60_000,
      coalesceMs: 200,
      fetch: (union) => {
        this.pace.statsReset();
        return this.orders.fetchOrders(Number(s), Number(e), b.time_field || TIME_FIELD, union);
      },
      rowsOf: (result) => result,
      teamOf: (row) => {
        const r = row as Record<string, unknown>;
        const id = r['teamId'] ?? r['team_id'];
        return id == null || id === '' ? undefined : String(id);
      },
      project: (_full, filtered) => filtered as Record<string, unknown>[],
    });
    return {
      ok: true,
      rows,
      elapsed_sec: Math.round((Date.now() - t0) / 100) / 10,
      stats: this.pace.statsSnapshot(),
    };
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
   * 三段式取数（触发导出 → OSS 下载 xlsx → 解析）由 ScheduleExportFetchService 承担。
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
    try {
      const r = await this.scheduleExport.fetchStats(ids, b.start, b.end, b.cookie);
      return { ok: true, rows: r.rows, periods: r.periods, file_url: r.file_url };
    } catch (e) {
      return this.fail(e);
    }
  }

  /** 违规处罚 CSV，返回 `{text, file_url}`。 */
  @RequirePerm('view')
  @Post('violation-csv')
  async violationCsv(@Body() b: { start_ms?: number; end_ms?: number; cookie?: string }) {
    if (b?.start_ms == null || b?.end_ms == null) {
      return { ok: false, error: 'start_ms / end_ms 必填' };
    }
    try {
      const r = await this.violation.downloadCsv(Number(b.start_ms), Number(b.end_ms), b.cookie);
      return { ok: true, text: r.text, file_url: r.fileUrl };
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
        rowsOf: (result) => result.rows,
        teamOf: (row) => {
          const v = row as Record<string, unknown>;
          const id = v['teamId'] ?? v['team_id'] ?? v['team'];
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
      const view = await this.coordinator.run({
        key: `fetch:contact-im:${b.startDate}:${b.endDate}:${(b.region || []).join(',')}`,
        ttlMs: 60_000,
        fetch: () => this.contactImSvc.fetchReportView({
          startDate: b.startDate!,
          endDate: b.endDate!,
          region: Array.isArray(b.region) ? b.region : [],
        }),
      });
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
