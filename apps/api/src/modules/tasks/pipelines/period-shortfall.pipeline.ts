import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { TaskHandler, TaskRunContext, TaskStage } from '../task-handler.js';
import { Pipeline } from '../pipeline.js';
import { TaskHandlersService } from '../task-handlers.service.js';
import { AttendanceFetchService } from '../../../infra/fetch/sources/attendance-fetch.service.js';
import {
  AttendanceRealtimeStoreService,
  buildAttendancePayload,
} from '../../../infra/fetch/storage/attendance-realtime-store.service.js';
import { ScheduleFetchService } from '../../../infra/fetch/sources/schedule-fetch.service.js';
import { AeolusCookieService } from '../../../infra/fetch/creds/aeolus-cookie.service.js';
import { ReportRenderService, TeamItem, ShortfallStat } from '../../render/report-render.service.js';
import { MinioService } from '../../media/minio.service.js';
import { DingtalkService } from '../../dingtalk/dingtalk.service.js';
import { StationManagersService } from '../../notify/station-managers.service.js';
import { DingtalkIdBaseService } from '../../dingtalk-id/dingtalk-id-base.service.js';
import { PRODUCTION_GROUP_NAME } from '../../notify/notify-config.js';
import { readKnownTeams } from '../../../infra/fetch/sources/teams-fetch.service.js';
import { dirs } from '../../../config/paths.js';

/** 实时考勤状态（与 AttendRealtimeBoard.vue workStatusInfo 同口径）：1上班 / 2小休 / 3下班 / 4申请小休 / 5申请下班。 */
const STATE_LABEL: Record<number, string> = {
  1: '上班',
  2: '小休',
  3: '下班',
  4: '申请小休',
  5: '申请下班',
};

const TEST_GROUP_QUERY = '机器人测试';

interface Slot {
  startMin: number;
  endMin: number;
  code: number;
  name: string;
  range: string;
}

/** 与实时在线播报同口径的时段划分（取数 timeCode 一致）。 */
const TIME_SLOTS: Slot[] = [
  { startMin: 0, endMin: 360, code: 100, name: '凌晨1', range: '00:00-06:00' },
  { startMin: 360, endMin: 480, code: 111, name: '早餐1', range: '06:00-08:00' },
  { startMin: 480, endMin: 630, code: 112, name: '早餐2', range: '08:00-10:30' },
  { startMin: 630, endMin: 810, code: 120, name: '午高峰', range: '10:30-13:30' },
  { startMin: 810, endMin: 930, code: 130, name: '下午茶1', range: '13:30-15:30' },
  { startMin: 930, endMin: 1050, code: 131, name: '下午茶2', range: '15:30-17:30' },
  { startMin: 1050, endMin: 1200, code: 140, name: '晚高峰', range: '17:30-20:00' },
  { startMin: 1200, endMin: 1320, code: 150, name: '夜宵1', range: '20:00-22:00' },
  { startMin: 1320, endMin: 1440, code: 151, name: '夜宵2', range: '22:00-24:00' },
];

/** 数字归一化：对齐 Python _norm_int，null/''/非数字一律记 0，杜绝 NaN 进入判定与图片。 */
function toCount(v: unknown): number {
  if (v == null || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** 'HH:MM' → 分钟；非法返回 null。 */
function hmToMin(s: unknown): number | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 47 || min > 59) return null;
  return h * 60 + min;
}

/** 与实时在线播报同口径的有效在线时长展示（输入为秒）。 */
function fmtDuration(sec: unknown): string {
  const n = toCount(sec);
  if (!n) return '0';
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  return h > 0 ? `${h}h${m}m` : `${m}m`;
}

/** 从排班目标按「当天 + 当前时段码」取应排人数（predictNum）。 */
function extractPredictNum(days: any[], dateStr: string, timeCode: number): number {
  const list = days || [];
  const day = list.find((d) => String(d?.shiftDate ?? d?.date ?? '') === dateStr) || list[0];
  const p = (day?.timeList || []).find(
    (x: any) => String(x?.timeCode ?? x?.time_code) === String(timeCode),
  );
  return toCount(p?.predictNum ?? p?.predict_num ?? 0);
}

/**
 * 单站点统计 → [应排, 实排, 达标, 预计达标, 不可达标]。
 * 应排=排班目标 predictNum；实排=实时考勤有排班骑手数；
 * 达标=完整要求（单量+时长）已达成；
 * 预计达标=只看时长：当前有效在线 + 时段剩余时长 ≥ 整段有效在线时长要求（不看单量）；
 * 不可达标=预计达标的补集，即时段结束前全勤在线也补不齐时长要求。
 */
function teamStats(
  data: Record<string, any>,
  queryCode: number,
  req: Requirement,
  target: number,
): ShortfallStat {
  const riders: Record<string, any>[] = data.result?.data ?? [];
  const sched = riders.filter((r) => (r.timeCode || []).includes(queryCode));
  const secFull = req.hours_full * 3600;
  const remainSec = Math.max(0, (req.total_min - req.elapsed_min) * 60);
  let achieved = 0;
  let predicted = 0;
  let noCatchUp = 0;
  for (const r of sched) {
    const finish = toCount(r.timeFinishOrder);
    const validSec = toCount(r.timeValidOnlineTime);
    if (finish >= req.orders_full && validSec >= secFull) achieved++;
    // 预估只看时长能否补上，与单量无关
    if (validSec + remainSec >= secFull) predicted++;
    else noCatchUp++;
  }
  return [target, sched.length, achieved, predicted, noCatchUp];
}

interface DmTarget {
  name: string;
  teamItems: TeamItem[];
  rows: DetailRow[];
  stats: Record<string, ShortfallStat>;
  path: string;
  url?: string;
}

interface DetailRow {
  knightName: string;
  site: string;
  state: string;
  achievement: string;
  delivering: number;
  slotFinish: number;
  slotValid: string;
  fullFinish: number;
  fullValid: string;
}

/** 从有排班骑手里筛未达标者：单量不足 或 有效在线时长不足（两项都满足才算达标）。 */
function filterShortfall(
  data: Record<string, any>,
  queryCode: number,
  siteName: string,
  req: Requirement,
): DetailRow[] {
  const riders: Record<string, any>[] = data.result?.data ?? [];
  const rows: DetailRow[] = [];
  const secFull = req.hours_full * 3600;
  const remainSec = Math.max(0, (req.total_min - req.elapsed_min) * 60);
  for (const r of riders) {
    if (!(r.timeCode || []).includes(queryCode)) continue;
    const finish = toCount(r.timeFinishOrder);
    const validSec = toCount(r.timeValidOnlineTime);
    if (finish >= req.req_orders && validSec >= req.req_sec) continue;
    rows.push({
      knightName: r.knightName,
      site: siteName,
      state: STATE_LABEL[r.workStatus] ?? String(r.workStatus),
      achievement: validSec + remainSec >= secFull ? '可达标' : '不可达标',
      delivering: toCount(r.deliveryOrder),
      slotFinish: finish,
      slotValid: fmtDuration(validSec),
      fullFinish: toCount(r.fullDayFinishOrder),
      fullValid: fmtDuration(r.fullDayValidOnlineTime),
    });
  }
  return rows;
}

interface Requirement {
  orders_full: number;
  hours_full: number;
  ratio: number;
  req_orders: number;
  req_sec: number;
  elapsed_min: number;
  total_min: number;
  source: string;
  /** 本接口时段汇总了哪些考核配置段（凌晨会合并 3 段）。 */
  merged_periods?: string[];
}

interface Summary {
  /** 快照归属日期（北京时间 YYYY-MM-DD）；render 从表读回时按它定位。 */
  date: string;
  query_time: string;
  slot_code: number;
  slot_name: string;
  slot_range: string;
  requirement: Requirement;
  teams: Record<string, any>[];
  /** 本轮取数失败的站点（未纳入统计），用于图片/消息显式提示。 */
  failed_teams?: { team_id: string; name: string; reason: string }[];
  total: Record<string, any>;
}

/** 时段未达标提醒（图片版式仿照实时在线播报，判定口径取考核设置的时段要求）。 */
@Injectable()
export class PeriodShortfallPipeline implements TaskHandler {
  readonly id = 'period_shortfall';
  readonly stages: TaskStage[] = [
    { id: 'fetch', name: '拉取实时考勤并判定未达标' },
    { id: 'render', name: '渲染图片' },
    { id: 'upload', name: '上传图片到MinIO' },
    { id: 'send', name: '发送消息到钉钉' },
  ];
  private readonly outDir: string;

  constructor(
    private readonly handlers: TaskHandlersService,
    private readonly fetchSvc: AttendanceFetchService,
    private readonly attStore: AttendanceRealtimeStoreService,
    private readonly scheduleSvc: ScheduleFetchService,
    private readonly cookies: AeolusCookieService,
    private readonly render: ReportRenderService,
    private readonly minio: MinioService,
    private readonly dingtalk: DingtalkService,
    private readonly stationManagers: StationManagersService,
    private readonly dingtalkIds: DingtalkIdBaseService,
    config: ConfigService,
  ) {
    this.handlers.register(this);
    const root = path.resolve(
      config.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..'),
    );
    this.outDir = path.join(root, 'apps', 'api', 'runtime', 'jobs', 'period_shortfall', 'out');
  }

  private get imgPath(): string {
    return path.join(this.outDir, 'period_shortfall.png');
  }
  private get summaryPath(): string {
    return path.join(this.outDir, 'period_shortfall_summary.json');
  }
  private get lastTeamsFile(): string {
    return path.join(this.outDir, 'last_teams.txt');
  }

  private currentSlot(): { slot: Slot; elapsedMin: number } {
    const now = new Date(Date.now() + 8 * 3600 * 1000);
    const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
    let slot = TIME_SLOTS[0];
    for (const s of TIME_SLOTS) {
      if (mins >= s.startMin) slot = s;
      else break;
    }
    const elapsedMin = Math.max(0, Math.min(slot.endMin - slot.startMin, mins - slot.startMin));
    return { slot, elapsedMin };
  }

  /** 读「考核设置 → 时段设置」当前月配置，按名称匹配当前时段，按已过时间比例折算要求。 */
  private resolveRequirement(slot: Slot, elapsedMin: number, log: (s: string) => void): Requirement {
    const bj = new Date(Date.now() + 8 * 3600 * 1000);
    const month = `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}`;
    const cfgPath = dirs.computeAnalyticsCore(`period_config_${month}.json`);
    if (!fs.existsSync(cfgPath)) {
      throw new Error(
        `当前月（${month}）未配置时段要求，请到「考核设置 → 时段设置」保存后再运行（期望文件：${cfgPath}）`,
      );
    }
    let cfg: any;
    try {
      cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    } catch (e) {
      throw new Error(`时段配置解析失败（${cfgPath}）：${(e as Error).message}`);
    }
    const periods: any[] = Array.isArray(cfg.periods) ? cfg.periods : [];
    // 一个接口时段可能覆盖多个考核配置段（接口 code 100 覆盖 00:00-06:00，
    // 考核设置拆成凌晨1/2/3）。以考核设置为准：汇总该接口时段内所有配置段的要求，
    // 拿「整段累计单量」比「整段合计要求」，避免整段单量错配单个 2 小时段要求。
    const matched = periods.filter((p) => {
      const s = hmToMin(p.start);
      let e = hmToMin(p.end);
      if (s == null || e == null || s === e) return false; // 跳过「全天」等汇总行
      if (e < s) e += 1440; // 夜宵2 的 00:00 视为次日 24:00
      return s >= slot.startMin && e <= slot.endMin;
    });
    let picked = matched;
    if (!picked.length) {
      // 配置格式与时段表无法按范围对齐时，退回名称匹配（兼容旧配置）
      const byName = periods.find((p) => String(p.name) === slot.name);
      if (!byName) {
        throw new Error(`时段「${slot.name}」在 ${month} 的时段配置中未找到，请到「考核设置 → 时段设置」维护`);
      }
      picked = [byName];
    }
    const ordersFull = picked.reduce((sum, p) => sum + toCount(p.orders), 0);
    const hoursFull =
      Math.round(picked.reduce((sum, p) => sum + toCount(p.effective_online_req_h), 0) * 100) / 100;
    const totalMin = slot.endMin - slot.startMin;
    const ratio = totalMin > 0 ? Math.max(0, Math.min(1, elapsedMin / totalMin)) : 1;
    const reqOrders = Math.ceil(ordersFull * ratio);
    const reqSec = Math.round(hoursFull * 3600 * ratio);
    const names = picked.map((p) => String(p.name)).join('+');
    log(`[fetch] 达标要求来源：考核设置 → 时段设置（${month} / ${slot.name}${picked.length > 1 ? ` ← 合并 ${names}` : ''}）`);
    log(
      `  整段要求：${ordersFull} 单 / ${hoursFull}h；当前时段已过 ${elapsedMin}/${totalMin} 分钟（${(ratio * 100).toFixed(1)}%）`,
    );
    log(`  折算后要求：≥${reqOrders} 单 且 有效在线 ≥${fmtDuration(reqSec)}`);
    return {
      orders_full: ordersFull,
      hours_full: hoursFull,
      ratio,
      req_orders: reqOrders,
      req_sec: reqSec,
      elapsed_min: elapsedMin,
      total_min: totalMin,
      source: cfgPath,
      merged_periods: picked.map((p) => String(p.name)),
    };
  }

  private parseTeamsArg(s: string): TeamItem[] {
    const out: TeamItem[] = [];
    for (const raw of (s || '').split(',')) {
      const part = raw.trim();
      if (!part) continue;
      const sep = part.includes('=') ? '=' : part.includes('：') ? '：' : null;
      if (sep) {
        const [tid, name] = part.split(sep);
        out.push([String(Number(tid.trim())), name.trim()]);
      } else {
        out.push([String(Number(part)), part]);
      }
    }
    if (!out.length) throw new Error('--teams 没解析到任何站点');
    return out;
  }

  private loadLastTeams(): TeamItem[] {
    if (!fs.existsSync(this.lastTeamsFile)) return [];
    try {
      const s = fs.readFileSync(this.lastTeamsFile, 'utf-8').trim();
      if (!s) return [];
      return this.parseTeamsArg(s);
    } catch {
      return [];
    }
  }

  private saveLastTeams(items: TeamItem[], log: (s: string) => void): void {
    try {
      fs.mkdirSync(this.outDir, { recursive: true });
      fs.writeFileSync(this.lastTeamsFile, items.map(([t, n]) => `${t}=${n}`).join(','), 'utf-8');
    } catch (e) {
      log(`  ⚠ 写入上次站点记录失败：${(e as Error).message}`);
    }
  }

  /** 只给纯 ID 时，用本地记录 + 兜底清单补名（不联网）。 */
  private fillTeamNames(items: TeamItem[], log: (s: string) => void): TeamItem[] {
    const need = items.some(([tid, nm]) => String(nm) === String(tid));
    if (!need) return items;
    const mapping: Record<string, string> = {};
    for (const t of readKnownTeams()) mapping[t.id] = t.name;
    for (const [tid, nm] of this.loadLastTeams()) mapping[tid] = nm;
    const out: TeamItem[] = items.map(([tid, nm]) => [tid, mapping[tid] || nm]);
    const still = out.filter(([t, n]) => String(n) === String(t)).map(([t]) => t);
    if (still.length) {
      log(`  ⚠ 有 ${still.length} 个站点 ID 查不到名字（图片上会显示 ID）：${still.join(',')}`);
      log(`     在界面上重新勾选一次站点，即可把名称写入 ${this.lastTeamsFile}`);
    }
    return out;
  }

  /**
   * 严格校验考勤信封：只认 result.code=200 且 result.success 非 false 且 result.data 为数组。
   * 风神偶发「HTTP 200 / 顶层 code=200，但 result 内是降级错误」——过去被当作正常空数据，
   * 直接渲染出「全员达标」的空图；这里显式报错，触发上层重登或直接失败。
   */
  private assertAttendanceData(data: Record<string, any>, name: string): void {
    const code = data?.code;
    const result = data?.result;
    const rcode = result?.code;
    const rmsg = String(result?.msg ?? result?.message ?? '');
    const emsg = String(data?.error?.message ?? '');
    if (
      code === 401 ||
      String(code) === '401' ||
      rcode === 401 ||
      String(rcode) === '401' ||
      String(rcode).toUpperCase() === 'UNAUTHORIZED' ||
      data?.error?.name === 'UNAUTHORIZED' ||
      emsg.includes('未登录') ||
      /未登录|会话失效|登录失败|token失效/i.test(rmsg)
    ) {
      throw new Error(`风神未登录/会话失效（${name}）：${rmsg || emsg || `code=${code ?? rcode}`}`);
    }
    if (!data || result == null) {
      throw new Error(`风神返回异常（${name}）：缺少 result`);
    }
    if (rcode != null && String(rcode) !== '200' && String(rcode) !== '0') {
      throw new Error(`风神返回异常（${name}）：result.code=${rcode} ${rmsg}`.trim());
    }
    if (result.success === false) {
      throw new Error(`风神返回异常（${name}）：result.success=false ${rmsg}`.trim());
    }
    if (!Array.isArray(result.data)) {
      throw new Error(`风神返回异常（${name}）：result.data 不是数组（实际 ${typeof result.data}）`);
    }
  }

  private isAuthError(e: unknown): boolean {
    const m = (e as Error)?.message || '';
    return /未登录|会话失效|UNAUTHORIZED|401/.test(m);
  }

  async run(ctx: TaskRunContext): Promise<void> {
    const a = ctx.args;
    const testMode = Boolean(a['--test']);
    const noAt = testMode || Boolean(a['--no-at']);
    const noDm = Boolean(a['--no-dm']);
    const groupArg = String(a['--group'] ?? a['--group-name'] ?? '');
    const teamArg = a['--teams'] ? this.parseTeamsArg(String(a['--teams'])) : null;

    const state: {
      teamItems?: TeamItem[];
      stats?: Record<string, ShortfallStat>;
      allRows?: DetailRow[];
      summary?: Summary;
      imgUrl?: string;
      dmTargets?: Map<string, DmTarget>;
    } = {};
    const p = new Pipeline(ctx, state);

    p.stage('fetch', '拉取实时考勤并判定未达标', async () => {
      if (!this.attStore.ready) throw new Error('数据库未启用，实时考勤快照表不可用');
      const { slot, elapsedMin } = this.currentSlot();
      const req = this.resolveRequirement(slot, elapsedMin, (s) => ctx.log(s));
      const bj = new Date(Date.now() + 8 * 3600 * 1000);
      const pp = (n: number) => String(n).padStart(2, '0');
      const statDate = `${bj.getUTCFullYear()}-${pp(bj.getUTCMonth() + 1)}-${pp(bj.getUTCDate())}`;
      const cookie = await this.cookies.ensure();

      let teamItems: TeamItem[];
      if (teamArg) {
        teamItems = this.fillTeamNames(teamArg, (s) => ctx.log(s));
        ctx.log(`[fetch] 站点来源：界面勾选 / 命令行指定，共 ${teamItems.length} 个`);
      } else {
        teamItems = this.loadLastTeams();
        if (teamItems.length) {
          ctx.log(`[fetch] 站点来源：沿用上次选择（${this.lastTeamsFile}），共 ${teamItems.length} 个`);
        } else {
          teamItems = readKnownTeams().map((t) => [t.id, t.name] as TeamItem);
          ctx.log(`  ⚠ 没有上次选择记录，回落落盘站点目录（${teamItems.length} 个）`);
        }
      }
      this.saveLastTeams(teamItems, (s) => ctx.log(s));
      ctx.log(`[fetch] 时段：${slot.name}（${slot.code}，${slot.range}），站点 ${teamItems.length} 个：`);
      for (const [tid, nm] of teamItems) ctx.log(`    - ${nm} (${tid})`);

      const stats: Record<string, ShortfallStat> = {};
      const allRows: DetailRow[] = [];
      const failedTeams: { team_id: string; name: string; reason: string }[] = [];
      let totalRiders = 0;
      const results = await Promise.all(
        teamItems.map(async ([teamId, name]) => {
          let data: any = null;
          let err: string | null = null;
          try {
            data = await this.fetchSvc.fetchTeam(teamId, slot.code, cookie);
            this.assertAttendanceData(data, name);
          } catch (e1) {
            if (!this.isAuthError(e1)) throw e1;
            try {
              const cookie2 = await this.cookies.relogin();
              data = await this.fetchSvc.fetchTeam(teamId, slot.code, cookie2);
              this.assertAttendanceData(data, name);
            } catch (e2) {
              err = (e2 as Error).message;
            }
          }
          let target = 0;
          if (!err) {
            try {
              const days = await this.scheduleSvc.query(teamId, statDate, statDate, 4);
              target = extractPredictNum(days, statDate, slot.code);
            } catch (e) {
              ctx.log(`  ⚠ [${name}] 排班目标取数失败，应排记 0：${(e as Error).message}`);
            }
          }
          return { teamId, name, data, target, err };
        }),
      );
      for (const { teamId, name, data, target, err } of results) {
        if (err || !data) {
          const reason = err || '无考勤数据';
          failedTeams.push({ team_id: teamId, name, reason });
          ctx.log(`  ✗ [${name}] 查询失败：${reason}（本轮不纳入统计）`);
          continue;
        }
        const riders: Record<string, any>[] = data.result?.data ?? [];
        totalRiders += riders.length;
        if (!riders.length) ctx.log(`  ⚠ [${name}] 考勤返回 0 名骑手（本时段无数据）`);
        const st = teamStats(data, slot.code, req, target);
        stats[teamId] = st;
        const rows = filterShortfall(data, slot.code, name, req);
        ctx.log(
          `  [${name}] 应排 ${st[0]} | 实排 ${st[1]} | 达标 ${st[2]} | 预计达标 ${st[3]} | 不可达标 ${st[4]} | 折算未达标 ${rows.length} 人`,
        );
        for (const r of rows) {
          ctx.log(
            `    - ${r.knightName} 状态=${r.state} 本时段完成=${r.slotFinish} 本时段有效在线=${r.slotValid}`,
          );
        }
        allRows.push(...rows);
        const saved = await this.attStore.replaceSnapshot(
          String(teamId), statDate, buildAttendancePayload(data, slot.code),
        );
        if (!saved) ctx.log(`  ⚠ [${name}] 快照写入跳过（payload 为空）`);
      }
      ctx.log(
        `[fetch] 汇总：未达标明细 ${allRows.length} 人 | 成功站点 ${Object.keys(stats).length}/${teamItems.length} | 骑手总数 ${totalRiders}`,
      );
      if (Object.keys(stats).length === 0) {
        const detail = failedTeams.length
          ? `：${failedTeams.map((t) => `${t.name}(${t.reason})`).join('；')}`
          : '';
        throw new Error(`所有站点考勤查询均失败（风神登录态可能已失效，请重登后重试）${detail}`);
      }
      if (totalRiders === 0) {
        throw new Error('所有站点考勤均返回 0 名骑手（接口可能降级），为避免误发「全员达标」空图，本轮中止');
      }

      let tTarget = 0;
      let tSched = 0;
      let tAchieved = 0;
      let tPredicted = 0;
      let tNoCatchUp = 0;
      const teamsSummary: Record<string, any>[] = [];
      for (const [teamId, name] of teamItems) {
        if (!(teamId in stats)) continue;
        const [target, sched, achieved, predicted, noCatchUp] = stats[teamId];
        teamsSummary.push({
          team_id: teamId,
          name,
          target,
          sched,
          achieved,
          predicted,
          no_catch_up: noCatchUp,
          detail_count: allRows.filter((r) => r.site === name).length,
        });
        tTarget += target;
        tSched += sched;
        tAchieved += achieved;
        tPredicted += predicted;
        tNoCatchUp += noCatchUp;
      }
      const summary: Summary = {
        date: statDate,
        query_time: `${bj.getUTCFullYear()}-${pp(bj.getUTCMonth() + 1)}-${pp(bj.getUTCDate())} ${pp(bj.getUTCHours())}:${pp(bj.getUTCMinutes())}:${pp(bj.getUTCSeconds())}`,
        slot_code: slot.code,
        slot_name: slot.name,
        slot_range: slot.range,
        requirement: req,
        teams: teamsSummary,
        failed_teams: failedTeams,
        total: {
          target: tTarget,
          sched: tSched,
          achieved: tAchieved,
          predicted: tPredicted,
          no_catch_up: tNoCatchUp,
          detail_count: allRows.length,
        },
      };
      fs.writeFileSync(this.summaryPath, JSON.stringify(summary, null, 2), 'utf-8');
      ctx.log(`[fetch] summary 已落盘：${this.summaryPath}`);

      state.teamItems = teamItems;
      state.stats = stats;
      state.allRows = allRows;
      state.summary = summary;
    });

    p.stage('render', '渲染图片', async () => {
      const summary = this.loadSummary();
      const { allRows, teamItems, stats } = await this.rebuild(summary, ctx);
      ctx.log(`[render] 未达标节点数：${allRows.length} | 站点数：${teamItems.length}`);
      const out = this.render.renderAllTeams(
        allRows as never,
        summary.slot_name,
        summary.slot_range,
        teamItems,
        stats as never,
        this.imgPath,
        summary.query_time,
        '时段未达标提醒',
        '✓ 当前时段所有有排班骑手均已达标',
        'shortfall',
        true,
        this.failedTeamsNote(summary),
      );
      ctx.log(`[render] PNG 已生成：${out}`);

      if (noDm) {
        ctx.log('（--no-dm）跳过私发负责人专属图。');
        return;
      }
      // 按负责人拆分：一个负责人一张图，只含其名下站点的统计卡 + 明细。
      const dmTargets = await this.buildDmTargets(summary, allRows, teamItems, stats, ctx);
      state.dmTargets = dmTargets;
      ctx.log(`[render] 私发负责人专属图已生成：${dmTargets.size} 张`);
    });

    p.stage('upload', '上传图片到MinIO', async () => {
      if (!fs.existsSync(this.imgPath)) {
        throw new Error(`找不到图片：${this.imgPath}；先跑 render 节点`);
      }
      state.imgUrl = await this.minio.upload(this.imgPath, 'period_shortfall');
      ctx.log(`[upload] 图片已上传：${state.imgUrl}`);
      if (state.dmTargets) {
        for (const [oid, t] of state.dmTargets) {
          t.url = await this.minio.upload(t.path, 'period_shortfall');
          ctx.log(`[upload] 私发专属图已上传（${t.name} / ${oid}）：${t.url}`);
        }
      }
    });

    p.stage('send', '发送消息到钉钉', async () => {
      let groupId = groupArg;
      if (!groupId) {
        groupId = PRODUCTION_GROUP_NAME;
        ctx.log(`⚠ 未指定 --group / --group-name，回落到默认群「${PRODUCTION_GROUP_NAME}」（生产）`);
        ctx.log(`  试跑请加 --test（自动切「${TEST_GROUP_QUERY}」群且不 @ 真人）`);
      }
      if (!fs.existsSync(this.imgPath)) {
        throw new Error(`找不到图片：${this.imgPath}；先跑 render 节点`);
      }
      if (!fs.existsSync(this.summaryPath)) {
        throw new Error(`找不到汇总：${this.summaryPath}；先跑 fetch 节点`);
      }
      const summary = this.loadSummary();
      const imgUrl = state.imgUrl || (await this.minio.upload(this.imgPath, 'period_shortfall'));
      const tot = summary.total;
      const req = summary.requirement;
      const reqText = `≥${req.req_orders} 单 且 有效在线 ≥${fmtDuration(req.req_sec)}`;

      const rows = state.allRows || (await this.rebuild(summary, ctx)).allRows;
      const siteCounts = new Map<string, number>();
      for (const r of rows) siteCounts.set(r.site, (siteCounts.get(r.site) || 0) + 1);

      const idToName = new Map<string, string>();
      const siteMentions: string[] = [];
      const unmappedSites: string[] = [];
      const missingNames = new Set<string>();
      for (const [site, count] of siteCounts) {
        const names = this.stationManagers.managersForTeam(site);
        const { resolved, missing } = await this.dingtalkIds.resolveNamesAuto(names);
        for (const m of missing) missingNames.add(m);
        if (!resolved.length) {
          unmappedSites.push(site);
          ctx.log(`  ⚠ [${site}] ${count} 人未达标，但未配置负责人映射，跳过 @`);
          continue;
        }
        for (const [n, oid] of resolved) idToName.set(oid, n);
        const tag = noAt ? '' : resolved.map(([, o]) => `<@${o}>`).join(' ');
        siteMentions.push(`- ${site}（${count} 人未达标）${tag ? `：${tag}` : ''}`);
        ctx.log(`  [@] ${site}（${count} 人未达标）→ ${resolved.map(([n]) => n).join('、')}`);
      }
      if (missingNames.size) {
        ctx.log(`[warn] 以下负责人未解析到 openDingTalkId，已跳过 @：${[...missingNames].sort().join('、')}`);
      }

      let ids: string[];
      let tail: string;
      if (!rows.length) {
        ids = [];
        tail = `当前时段未发现未达标骑手（要求：${reqText}），无需站长跟进。`;
      } else if (siteMentions.length) {
        ids = [...idToName.keys()];
        tail =
          `请以下站长关注当前时段未达标的骑手（共 ${tot.detail_count} 人，要求：${reqText}）：\n` +
          siteMentions.join('\n') +
          (unmappedSites.length
            ? `\n\n⚠ ${unmappedSites.join('、')} 未配置负责人映射，未 @ 到人（请在「系统设置 → 站点负责人设置」维护）`
            : '');
      } else {
        ids = [];
        ctx.log(`[warn] 没有任何站点匹配到负责人，本轮不 @（匹配不到的站点：${unmappedSites.join('、')}）`);
        tail =
          `当前时段未达标骑手（共 ${tot.detail_count} 人，要求：${reqText}）：\n` +
          unmappedSites.map((s) => `- ${s}`).join('\n') +
          `\n\n⚠ 以上站点未匹配到负责人，未 @ 到人（请在「系统设置 → 站点负责人设置」维护）`;
      }
      if (summary.failed_teams?.length) {
        const detail = summary.failed_teams
          .map((t) => `${t.name}（${t.reason}）`)
          .join('、');
        tail += `\n\n⚠ 以下站点本次取数失败，未纳入统计：${detail}`;
      }
      if (noAt) ids = [];
      const text = `![时段未达标提醒](${imgUrl})\n\n${tail}`;
      const out = await this.dingtalk.sendMessage({ group: groupId, text, atOpenDingTalkIds: ids });
      ctx.log(`[send] 群消息发送：${JSON.stringify(out).slice(0, 300)}`);

      // ── 按站点私发负责人（--no-dm 可关）：每个负责人一张专属图 ──
      if (noDm) {
        ctx.log('（--no-dm）跳过按站点私发负责人。');
        return;
      }
      let targets = state.dmTargets;
      if (!targets) {
        // 从 send 节点起跑（--begin send）时现场兜底拆分
        const rebuilt = await this.rebuild(summary, ctx);
        const built = await this.buildDmTargets(summary, rows, rebuilt.teamItems, rebuilt.stats, ctx);
        targets = built;
        state.dmTargets = built;
      }
      if (!targets.size) {
        ctx.log('[warn] 没有可私发的负责人（映射为空或 openDingTalkId 未解析），跳过私发');
        return;
      }
      let dmOk = 0;
      let dmFail = 0;
      for (const [oid, t] of targets) {
        let dmUrl = t.url;
        if (!dmUrl && fs.existsSync(t.path)) {
          try {
            dmUrl = await this.minio.upload(t.path, 'period_shortfall');
            t.url = dmUrl;
          } catch (e) {
            ctx.log(`[warn] 私发图上传失败（${t.name}）：${(e as Error).message}`);
          }
        }
        const imgLine = dmUrl ? `![时段未达标提醒](${dmUrl})\n\n` : '';
        const siteNames = [...new Set(t.rows.map((r) => r.site))].join('、');
        const dmText =
          `${imgLine}您名下站点 ${siteNames} 当前时段有 ${t.rows.length} 人未达标（要求：${reqText}），请关注跟进。`;
        try {
          await this.dingtalk.sendDm({ openDingTalkId: oid, text: dmText });
          dmOk++;
          ctx.log(`[send] 私发 ${t.name}（${siteNames}，${t.rows.length} 人，专属图: ${dmUrl ? '是' : '否'}）`);
        } catch (e) {
          dmFail++;
          ctx.log(`[warn] 私发 ${t.name}（${oid}）失败：${(e as Error).message}`);
        }
      }
      ctx.log(`[send] 私发完成：成功 ${dmOk} 人，失败 ${dmFail} 人。`);
    });

    await p.run();
  }

  /** 取数失败站点的简短提示（图片页头用；完整原因写日志与群消息）。 */
  private failedTeamsNote(summary: Summary): string {
    const failed = summary.failed_teams || [];
    return failed.length ? `${failed.length} 个站点取数失败未纳入（详见任务日志）` : '';
  }

  private loadSummary(): Summary {
    if (!fs.existsSync(this.summaryPath)) {
      throw new Error(`找不到汇总：${this.summaryPath}；请先跑 fetch 节点`);
    }
    return JSON.parse(fs.readFileSync(this.summaryPath, 'utf-8')) as Summary;
  }

  /** 按负责人拆分站点并渲染专属图：openDingTalkId → 名下站点/明细/统计/图片路径。 */
  private async buildDmTargets(
    summary: Summary,
    allRows: DetailRow[],
    teamItems: TeamItem[],
    stats: Record<string, ShortfallStat>,
    ctx: TaskRunContext,
  ): Promise<Map<string, DmTarget>> {
    const sitesWithRows = new Set(allRows.map((r) => r.site));
    const allNames = new Set<string>();
    for (const site of sitesWithRows) {
      for (const m of this.stationManagers.managersForTeam(site)) allNames.add(m);
    }
    const { resolved, missing } = await this.dingtalkIds.resolveNamesAuto(allNames);
    if (missing.length) {
      ctx.log(`[warn] 以下负责人未解析到 openDingTalkId，跳过私发：${[...missing].sort().join('、')}`);
    }
    const nameToOid = new Map(resolved);
    const byOid = new Map<string, { name: string; sites: Set<string> }>();
    for (const site of sitesWithRows) {
      for (const m of this.stationManagers.managersForTeam(site)) {
        const oid = nameToOid.get(m);
        if (!oid) continue;
        let t = byOid.get(oid);
        if (!t) {
          t = { name: m, sites: new Set() };
          byOid.set(oid, t);
        }
        t.sites.add(site);
      }
    }
    const out = new Map<string, DmTarget>();
    for (const [oid, t] of byOid) {
      const myTeamItems = teamItems.filter(([, nm]) => t.sites.has(nm));
      const myStats: Record<string, ShortfallStat> = {};
      for (const [tid] of myTeamItems) myStats[tid] = stats[tid];
      const myRows = allRows.filter((r) => t.sites.has(r.site));
      const safeOid = oid.replace(/[^a-zA-Z0-9_-]/g, '_');
      const dmPath = path.join(this.outDir, `period_shortfall_dm_${safeOid}.png`);
      this.render.renderAllTeams(
        myRows as never,
        summary.slot_name,
        summary.slot_range,
        myTeamItems,
        myStats as never,
        dmPath,
        summary.query_time,
        '时段未达标提醒',
        '✓ 当前时段所有有排班骑手均已达标',
        'shortfall',
        false,
        this.failedTeamsNote(summary),
      );
      out.set(oid, { name: t.name, teamItems: myTeamItems, rows: myRows, stats: myStats, path: dmPath });
    }
    return out;
  }

  /** render/send 单独跑时从快照表重建明细；slot 以写入时的 payload.tc 为准。 */
  private async rebuild(summary: Summary, ctx?: TaskRunContext): Promise<{
    allRows: DetailRow[];
    teamItems: TeamItem[];
    stats: Record<string, ShortfallStat>;
  }> {
    if (!this.attStore.ready) throw new Error('数据库未启用，无法从快照表重建明细');
    const teamsSummary = summary.teams || [];
    const teamItems: TeamItem[] = teamsSummary.map((t) => [String(t.team_id), String(t.name)]);
    const stats: Record<string, ShortfallStat> = {};
    for (const t of teamsSummary) {
      stats[String(t.team_id)] = [t.target, t.sched, t.achieved, t.predicted, t.no_catch_up];
    }
    const allRows: DetailRow[] = [];
    const req = summary.requirement;
    const statDate = summary.date || summary.query_time.slice(0, 10);
    for (const [tid, name] of teamItems) {
      const payload = await this.attStore.loadSnapshot(tid, statDate);
      if (!payload) {
        ctx?.log(`  ⚠ [${name}] 快照表无 ${statDate} 记录，跳过明细重建`);
        continue;
      }
      if (Number(payload.tc) !== Number(summary.slot_code)) {
        ctx?.log(`  ⚠ [${name}] 快照时段 ${payload.tc} 与汇总时段 ${summary.slot_code} 不一致，跳过明细重建`);
        continue;
      }
      const data = { result: { data: payload.rows } };
      allRows.push(...filterShortfall(data as never, payload.tc as number, name, req));
    }
    return { allRows, teamItems, stats };
  }
}
