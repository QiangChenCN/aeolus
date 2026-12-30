import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { TaskHandler, TaskRunContext, TaskStage, TaskStop } from '../task-handler.js';
import { Pipeline } from '../pipeline.js';
import { TaskHandlersService } from '../task-handlers.service.js';
import { ReportRenderService } from '../../render/report-render.service.js';
import { MinioService } from '../../media/minio.service.js';
import { DingtalkService } from '../../dingtalk/dingtalk.service.js';
import { RefreshAllService } from '../../../infra/fetch/runners/refresh-all.service.js';
import { DeliveryStoreService } from '../../delivery/delivery-store.service.js';
import { RawCacheService } from '../../../infra/fetch/storage/raw-cache.service.js';
import { AttendanceRealtimeStoreService } from '../../../infra/fetch/storage/attendance-realtime-store.service.js';
import { StationManagersService } from '../../notify/station-managers.service.js';
import { DingtalkIdBaseService } from '../../dingtalk-id/dingtalk-id-base.service.js';
import {
  bjYmd,
  computeTeam,
  configuredTeams,
  siteGrade,
  teamNames,
  RiderRow,
  TeamResult,
} from './standard-broadcast.compute.js';

/** 目标群缺省名（可在 tasks.json / 参数里覆盖）。 */
const DEFAULT_GROUP = '站点日常管理通知群';

function fmtPct(v: number | null | undefined): string {
  return v == null ? '—' : `${v}%`;
}
function fmtMin(v: number | null | undefined): string {
  if (v == null) return '—';
  const m = Math.round(v);
  if (m === 0) return '0';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return h > 0 ? `${h}h${mm}m` : `${mm}m`;
}
function fmtNum(v: number | null | undefined): string {
  return v == null ? '—' : String(v);
}

/** 把考勤 fetched_at（2026-12-11T17:05:37）显示成日期时间（2026-12-11 17:05:37）。 */
function fmtQueryTime(v: string | null | undefined): string {
  return v ? String(v).replace('T', ' ') : '未知';
}

/** 把 dws 的发送 JSON 回执翻成人话，避免把整坨 JSON 打到日志里。 */
function fmtSendResult(out: Record<string, any>): string {
  if (!out || typeof out !== 'object') return '未知结果';
  const data = out.data || {};
  const result = data.result || {};
  const errorMsg = data.errorMsg || result.friendlyHint || '';
  if (out.ok === false || data.success === false) {
    return `发送失败：${errorMsg || data.errorCode || '未知错误'}`;
  }
  if (out.outcome === 'pending') {
    const taskId = String(result.openTaskId || out.meta?.operation?.id || '').slice(0, 12);
    return `已提交钉钉，发送中${taskId ? `（任务号 ${taskId}…）` : ''}`;
  }
  if (data.success === true || out.ok === true) return '发送成功';
  return '已提交（结果待确认）';
}

interface RiderImgEntry {
  team_id: string;
  team_name: string;
  imgPath: string;
  url?: string;
}

interface BroadcastState {
  date: string;
  month: string;
  teams: [string, string][];
  /** 「取数」节点从 PG 读回的三源原始数据，供「计算」节点使用。 */
  ordersMap: Map<string, Record<string, any>[]>;
  schedMap: Map<string, Record<string, any>[]>;
  attMap: Map<string, any>;
  results: TeamResult[];
  stationImg?: string;
  stationUrl?: string;
  /** 未达成标准5骑手明细，每个站点一张图。 */
  riderImgs: RiderImgEntry[];
}

/** 标准达成播报：取数 → 计算 → 生成图片 → 上传 → 发群。 */
@Injectable()
export class StandardBroadcastPipeline implements TaskHandler {
  readonly id = 'standard_broadcast';
  readonly stages: TaskStage[] = [
    { id: 'fetch', name: '取数' },
    { id: 'compute', name: '计算' },
    { id: 'render', name: '生成图片' },
    { id: 'upload', name: '上传' },
    { id: 'send', name: '发群' },
  ];
  private readonly outDir: string;
  private readonly rawDir: string;
  private readonly cfgFile: string;

  constructor(
    private readonly handlers: TaskHandlersService,
    private readonly render: ReportRenderService,
    private readonly minio: MinioService,
    private readonly dingtalk: DingtalkService,
    private readonly refresh: RefreshAllService,
    private readonly deliveryStore: DeliveryStoreService,
    private readonly rawCache: RawCacheService,
    private readonly attStore: AttendanceRealtimeStoreService,
    private readonly stationManagers: StationManagersService,
    private readonly dingtalkIds: DingtalkIdBaseService,
    config: ConfigService,
  ) {
    this.handlers.register(this);
    const root = path.resolve(
      config.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..'),
    );
    this.outDir = path.join(root, 'apps', 'api', 'runtime', 'jobs', 'standard_broadcast', 'out');
    this.rawDir = path.join(root, 'apps', 'api', 'runtime', 'raw');
    this.cfgFile = path.join(
      root, 'services', 'compute', 'dashboard', 'standard', 'standard_grade_settings.json',
    );
  }

  private get stationImgPath(): string {
    return path.join(this.outDir, 'station.png');
  }
  /** 明细按站点拆分后的图片路径：unachieved_riders_<安全站点id>.png */
  private ridersImgPath(teamId: string): string {
    const safe = String(teamId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.outDir, `unachieved_riders_${safe}.png`);
  }

  private parseTeamsArg(s: string): [string, string][] {
    const out: [string, string][] = [];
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
    return out;
  }

  async run(ctx: TaskRunContext): Promise<void> {
    const a = ctx.args;
    // 开关是「不@站长」（--no-at），默认关闭即默认要 @ 站长；仅显式勾选时才跳过 @。
    const atManagers = !Boolean(a['--no-at']);
    // 统计日期固定为北京时间当天，不对外暴露日期参数。
    const date = bjYmd();
    const month = date.slice(0, 7);
    const groupArg = String(a['--group'] ?? a['--group-name'] ?? '').trim();
    const teamsArg = String(a['--teams'] || '').trim();

    const state: BroadcastState = {
      date, month, teams: [], ordersMap: new Map(), schedMap: new Map(),
      attMap: new Map(), results: [], riderImgs: [],
    };
    const p = new Pipeline(ctx, state);

    // ── 主节点 1：取数（拉新三源落库 + 从库读回），只做 IO，不做计算 ──
    p.stage('fetch', '取数', async () => {
      const cfgText = fs.readFileSync(this.cfgFile, 'utf-8');
      const names = teamNames(
        fs.existsSync(path.join(this.rawDir, '..', 'teams.json'))
          ? fs.readFileSync(path.join(this.rawDir, '..', 'teams.json'), 'utf-8')
          : null,
      );

      let teams: [string, string][];
      if (teamsArg) {
        teams = this.parseTeamsArg(teamsArg).map(([id, name]) => [id, name && name !== id ? name : names.get(id) || id]);
      } else {
        // 未指定站点 → 取该月「标准达成设置」中配置了的全部站点
        teams = configuredTeams(cfgText, month).map((id) => [id, names.get(id) || id]);
      }
      if (!teams.length) throw new Error(`月份 ${month} 未配置任何参与考核站点，也没有通过 --teams 指定站点`);
      if (!this.deliveryStore.ready || !this.attStore.ready) {
        throw new Error('数据库未启用（DATABASE_URL 缺失），无法拉新数据落库');
      }

      const ids = teams.map(([id]) => id);
      ctx.log(`  拉取最新三源并落库：${date} · ${ids.length} 个站点`);

      // 1) 运单：一次导出全部站点 → 覆盖写 PG delivery_realtime（唯一运单落点）
      const ord = await this.refresh.refreshOrders(ids, date);
      ctx.log(`  运单：全量 ${ord.total} 条，命中 ${ord.hit} 条，写实时表 ${ord.perTeam.filter((x) => x.saved).length}/${ids.length} 站`);

      // 2) 排班 + 考勤：逐站拉取（排班只写原始层文件；考勤清空重写入专用表）
      for (const [tid, tname] of teams) {
        if (ctx.isStopped()) throw new TaskStop('已请求终止');
        const sc = await this.refresh.fetchSchedule(tid, date);
        const at = await this.refresh.fetchAttendance(tid, date);
        ctx.log(`  · ${tname}：排班 ${sc.rows} 行 / 考勤 ${at.rows} 人（时段码 ${at.tc}）`);
      }

      // 3) 读回三源（与看板/计算层共用同一份落库数据），交给「计算」节点
      const ordersMap = await this.deliveryStore.getDayGrouped(date, ids);
      // 排班唯一落点是原始层文件（runtime/raw/sched_{team}_{date}.json），
      // 与 Python 计算层读的是同一份，播报不再另存一份 cron_kv 副本。
      const schedMap = new Map<string, Record<string, any>[]>();
      for (const tid of ids) {
        const rows = this.rawCache.readRaw<Record<string, any>[]>('sched', tid, date);
        if (rows) schedMap.set(tid, rows);
      }
      const attMap = new Map<string, any>();
      for (const tid of ids) attMap.set(tid, await this.attStore.loadSnapshot(tid, date));
      ctx.log(`  读回三源：运单 ${ordersMap.size}/${ids.length} 站 · 排班 ${schedMap.size}/${ids.length} 站 · 考勤 ${[...attMap.values()].filter(Boolean).length}/${ids.length} 站`);

      fs.mkdirSync(this.outDir, { recursive: true });
      state.teams = teams;
      state.ordersMap = ordersMap;
      state.schedMap = schedMap;
      state.attMap = attMap;
    });

    // ── 主节点 2：计算（纯计算，不再发网络请求）──
    p.stage('compute', '计算', async () => {
      const cfgText = fs.readFileSync(this.cfgFile, 'utf-8');
      const { teams, ordersMap, schedMap, attMap } = state;
      const results: TeamResult[] = [];
      for (const [tid, tname] of teams) {
        if (ctx.isStopped()) throw new TaskStop('已请求终止');
        const grade = siteGrade(cfgText, month, tid);
        if (!grade) {
          ctx.log(`  ⚠ ${tname}（${tid}）月份 ${month} 未配置考核标准，跳过`);
          continue;
        }
        const orders = ordersMap.get(tid);
        const sched = schedMap.get(tid);
        const att = attMap.get(tid);
        if (!orders || !sched || !att) {
          ctx.log(`  ⚠ ${tname}（${tid}）三源落库不齐（运单 ${orders?.length ?? '无'} / 排班 ${sched?.length ?? '无'} / 考勤 ${att ? '有' : '无'}），跳过`);
          continue;
        }
        const res = computeTeam(tid, tname, date, sched, orders, att, grade);
        results.push(res);
        const st = res.station;
        ctx.log(
          `  · ${tname}：天应排 ${fmtNum(st.scale_target)} | 排班 ${fmtNum(st.scheduled_num)} | ` +
          `排班满足率 ${fmtPct(st.schedule_rate)} | 有单 ${st.rider_with_order} | ` +
          `达标 ${st.achieved_num}(${fmtPct(st.achieved_rate)}) | 预计达成 ${st.expected_achievable_num} | ` +
          `未达成明细 ${res.unachieved.length} 人`,
        );
      }
      if (!results.length) throw new Error('所有站点均无可用三源落库数据，无法播报');

      state.results = results;
      ctx.log(`  计算完成：${results.length} 站 · 未达标准5骑手合计 ${results.reduce((s, r) => s + r.unachieved.length, 0)} 人`);
    });

    // ── 主节点 3：生成图片（站点汇总图 + 各站点骑手明细图）──
    p.stage('render', '生成图片', () => {
      const { results } = state;
      const dataTime = fmtQueryTime(results.map((r) => r.fetched_at).filter(Boolean)[0]);
      // ── 图 1：站点达成情况 ──
      const stCols: [string, number][] = [
        ['站点', 180], ['天应排', 76], ['门槛', 64], ['封顶', 64], ['排班', 64],
        ['排班满足率', 96], ['有单', 60], ['达标', 60], ['达标率', 78],
        ['预计达成', 84], ['预计达成率', 96],
        ['未达标', 64], ['标准1', 60], ['标准2', 60], ['标准3', 60], ['标准4', 60], ['标准5', 60],
      ];
      const stRows: (string | number)[][] = results.map((r) => {
        const s = r.station;
        return [
          s.team_name, fmtNum(s.scale_target), fmtNum(s.threshold_count), fmtNum(s.cap_count),
          fmtNum(s.scheduled_num), fmtPct(s.schedule_rate), s.rider_with_order, s.achieved_num,
          fmtPct(s.achieved_rate), s.expected_achievable_num, fmtPct(s.expected_achievable_rate),
          s.unmet_num, s.std_count[0], s.std_count[1], s.std_count[2], s.std_count[3], s.std_count[4],
        ];
      });
      // 合计行
      const sum = (f: (s: TeamResult['station']) => number | null) =>
        results.reduce((acc, r) => acc + (f(r.station) || 0), 0);
      const totalScale = sum((s) => s.scale_target);
      const totalSched = sum((s) => s.scheduled_num);
      const totalAch = sum((s) => s.achieved_num);
      const totalExp = sum((s) => s.expected_achievable_num);
      const totalWithOrder = sum((s) => s.rider_with_order);
      const totalUnmet = results.reduce((acc, r) => acc + r.station.unmet_num, 0);
      const totalStd = [0, 1, 2, 3, 4].map((i) => results.reduce((acc, r) => acc + r.station.std_count[i], 0));
      const totalRate = (n: number) => fmtPct(totalScale > 0 ? Math.round((n * 1000) / totalScale) / 10 : null);
      stRows.push([
        `合计（${results.length} 站）`, String(totalScale), '—', '—', String(totalSched),
        totalRate(totalSched),
        String(totalWithOrder), String(totalAch), totalRate(totalAch),
        String(totalExp), totalRate(totalExp),
        String(totalUnmet), ...totalStd.map(String),
      ]);
      const rateTone = (ri: number, ci: number, v: string) => {
        if (ri === stRows.length - 1) return undefined;
        if ([5, 8, 10].includes(ci) && v !== '—') {
          const n = parseFloat(v);
          if (Number.isFinite(n)) return n >= 80 ? 'good' : n < 60 ? 'bad' : 'warn';
        }
        return undefined;
      };
      this.render.renderTable({
        title: '站点达成情况',
        subtitles: [`查询时间：${dataTime}`],
        columns: stCols,
        rows: stRows,
        outPath: this.stationImgPath,
        highlight: rateTone,
        totalRowIndex: stRows.length - 1,
        footer: '数据来源：风神',
      });
      state.stationImg = this.stationImgPath;
      ctx.log(`  站点达成图：${this.stationImgPath}`);

      // ── 图 2..N：未达成标准5骑手明细，按站点各出一张（全量，不限条数） ──
      const rdCols: [string, number][] = [
        ['骑手', 92], ['排班', 64], ['有效单量', 78], ['有效在线', 88],
        ['全天背单', 88], ['达成状态', 100], ['距下一单量', 92], ['距下一时长', 92],
        ['距背单门槛', 92], ['预计达成', 88], ['在线状态', 76],
      ];
      state.riderImgs = [];
      for (const res of results) {
        const shown = res.unachieved;
        const rdRows: (string | number)[][] = shown.map((r: RiderRow) => [
          r.rider_name || r.rider_id, r.scheduled ? '排班' : '未排班有单',
          r.valid_orders, fmtMin(r.valid_online_min), fmtMin(r.carry_min),
          r.achieved_standard, fmtNum(r.next_order_gap), fmtMin(r.next_duration_gap),
          fmtMin(r.carry_gap), r.forecast, r.online_status,
        ]);
        const imgPath = this.ridersImgPath(res.station.team_id);
        this.render.renderTable({
          title: [
            { text: '未达标准5骑手明细-' },
            { text: res.station.team_name, size: 20 },
          ],
          subtitles: [`查询时间：${res.fetched_at ? fmtQueryTime(res.fetched_at) : dataTime}`],
          columns: rdCols,
          rows: rdRows,
          rowH: 34,
          outPath: imgPath,
          highlight: (ri, ci, v) => {
            const row = shown[ri];
            if (ci === 5) {
              if (v === '未达标') return { tone: 'bad', bold: true };
              if (v === '标准1') return { tone: 'warn', bold: true };
              if (row?.achieved === null) return 'warn';
              return undefined;
            }
            if (ci === 9 && ['不可达标', '背单时长未知'].includes(v)) return 'bad';
            if (ci === 9 && v === '已达成') return 'good';
            // 距下一单量/时长、距背单门槛：差异为 0 置灰（null 显示「—」保持原色）。
            if (ci === 6 && row?.next_order_gap === 0) return 'muted';
            if (ci === 7 && row?.next_duration_gap === 0) return 'muted';
            if (ci === 8 && row?.carry_gap === 0) return 'muted';
            // 在线状态：「下班」红色加粗提醒（口径取共享字典）。
            if (ci === 10 && v === '下班') {
              return { tone: 'bad', bold: true };
            }
            return undefined;
          },
          footer: '口径：全天有效单≥标准1 且 全天有效在线≥标准1 且 全天背单≥配置阈值，三条同时满足才算达成',
        });
        state.riderImgs.push({ team_id: res.station.team_id, team_name: res.station.team_name, imgPath });
        ctx.log(`  · ${res.station.team_name} 未达成标准5骑手图：${imgPath}（${shown.length} 人，全量）`);
      }
    });

    // ── 主节点 4：上传（图片到 MinIO 拿公网直链）──
    p.stage('upload', '上传', async () => {
      if (!state.stationImg || !state.riderImgs.length) {
        throw new Error('缺少图片路径；请先跑生成节点');
      }
      state.stationUrl = await this.minio.upload(state.stationImg, 'standard_broadcast');
      ctx.log(`  站点图：${state.stationUrl}`);
      for (const entry of state.riderImgs) {
        entry.url = await this.minio.upload(entry.imgPath, 'standard_broadcast');
        ctx.log(`  · ${entry.team_name} 未达成明细图：${entry.url}`);
      }
    });

    // ── 主节点 5：发群（组装 markdown 发钉钉群）──
    p.stage('send', '发群', async () => {
      const groupId = groupArg || DEFAULT_GROUP;
      ctx.log(`  组装播报消息并发送到群：${groupId}`);
      if (!groupArg) ctx.log(`  ⚠ 未指定 --group，回落到默认群「${DEFAULT_GROUP}」`);
      // send 节点单独跑时自行上传（兼容 --begin=send）：state 为空则从参数/磁盘重建明细图条目
      const stationUrl = state.stationUrl || (fs.existsSync(this.stationImgPath) ? await this.minio.upload(this.stationImgPath, 'standard_broadcast') : '');
      let riderImgs = state.riderImgs;
      if (!riderImgs.length) {
        const sitePairs: [string, string][] = state.results.length
          ? state.results.map((r) => [r.station.team_id, r.station.team_name])
          : this.parseTeamsArg(teamsArg);
        riderImgs = sitePairs
          .map(([id, nm]) => ({ team_id: id, team_name: nm, imgPath: this.ridersImgPath(id) }))
          .filter((e) => fs.existsSync(e.imgPath));
      }
      for (const entry of riderImgs) {
        if (!entry.url) entry.url = await this.minio.upload(entry.imgPath, 'standard_broadcast');
      }
      if (!stationUrl || !riderImgs.length) throw new Error('缺少图片直链/明细图；请先跑生成/上传节点');

      // @ 站长（按站点）：每个站点解析自己的站长，挂在该站图片说明后；未配置/未解析到则跳过该站。
      // 正常流程用本次播报站点；--begin=send 单独跑时 state 为空，用 --teams 参数兜底。
      const sitePairs: [string, string][] = state.results.length
        ? state.results.map((r) => [r.station.team_id, r.station.team_name])
        : this.parseTeamsArg(teamsArg);
      const atByTeam = new Map<string, string[]>();
      if (atManagers) {
        for (const [teamId, teamName] of sitePairs) {
          const names = this.stationManagers.managersForTeam(teamName);
          if (!names.length) {
            ctx.log(`  · ${teamName}：未配置站点负责人，跳过 @`);
            continue;
          }
          const { resolved, missing } = await this.dingtalkIds.resolveNamesAuto(names);
          const ids = resolved.map(([, oid]) => oid);
          if (missing.length) ctx.log(`  · ${teamName}：站长 ${[...missing].sort().join('、')} 未解析到 ID，已跳过 @`);
          atByTeam.set(teamId, ids);
          ctx.log(`  · ${teamName}：已 @ 站长 ${ids.length} 人`);
        }
      } else {
        ctx.log(`  已勾选「不@站长」，本次跳过 @`);
      }

      const totalUnmet = state.results.reduce((acc, r) => acc + r.station.unmet_num, 0);
      const queryTime = fmtQueryTime(state.results.map((r) => r.fetched_at).filter(Boolean)[0]);
      // 图片说明放图片下方并加横线；横线前留空行，避免被 markdown 当成 setext 标题。
      // @ 站长紧跟在本站图片说明后；没有该站点映射则整段跳过（无 @ 文本）。
      const riderSections = riderImgs
        .map((e) => {
          const ids = atByTeam.get(e.team_id) || [];
          const atLine = ids.length ? `\n请相关站长及时查看处理：${ids.map((i) => `<@${i}>`).join(' ')}` : '';
          return (
            `![${e.team_name}未达成明细](${e.url})\n` +
            `**${e.team_name} · 未达成标准5骑手明细**${atLine}\n\n---\n`
          );
        })
        .join('');
      const text =
        `### 标准达成播报\n\n` +
        `**未达标 ${totalUnmet} 人**\n\n` +
        `<font color="#999999">查询时间 ${queryTime}</font>\n\n` +
        `![站点达成情况](${stationUrl})\n` +
        `**各站点达成情况**\n\n---\n` +
        riderSections;
      // CLI 的 --at-open-dingtalk-ids 才真正触发 @（文本里的 <@id> 只负责渲染），传全站汇总。
      const allAtIds = [...new Set([...atByTeam.values()].flat())];
      const out = await this.dingtalk.sendMessage({ group: groupId, text, atOpenDingTalkIds: allAtIds });
      ctx.log(`  目标群：${groupId}；发送结果：${fmtSendResult(out)}`);
    });

    await p.run();
  }
}
