import { Injectable, Logger } from '@nestjs/common';
import { DeliveryFetchService } from '../sources/delivery-fetch.service.js';
import { parseXlsxBytes, OrderRow } from '../../../common/delivery-xlsx-parse.js';
import { DeliveryRealtimeWriterService } from '../storage/delivery-realtime-writer.service.js';
import { RawCacheService } from '../storage/raw-cache.service.js';
import {
  AttendanceRealtimeStoreService,
  buildAttendancePayload,
} from '../storage/attendance-realtime-store.service.js';
import { ScheduleFetchService } from '../sources/schedule-fetch.service.js';
import { AttendanceFetchService } from '../sources/attendance-fetch.service.js';

/**
 * 全量刷新编排（移植自 dashboard/standard/refresh_all.py 的阶段 0）。
 *
 * 阶段 0：按传入站点一次性导出运单（teamIds 过滤，替代原先「全量导出再分组」），
 * 再按 teamId 分组逐站落盘。不传站点时仍导出当前账号可见的全站数据。
 * 导出是异步生成 xlsx，比分页拉全量（约 125 页）省请求、避开分钟配额限流。
 *
 * 运单的唯一落点是 PG `delivery_realtime`（不再写 raw JSON / standard_raw）；
 * 排班仍落 `RawCacheService`（唯一落点，播报与 Python 计算读同一份），考勤落 `attendance_realtime`。
 *
 * 时间维度固定 trackingFinish（运单终态时间），与 Python 侧口径一致 ——
 * 用 trackingCreated 会漏「生成早于当天、当天接单完成」的改派/跨日单（实测少 34 行）。
 */
function dayRangeMs(date: string): [number, number] {
  return [Date.parse(`${date}T00:00:00.000+08:00`), Date.parse(`${date}T23:59:59.999+08:00`)];
}

/** 时段窗口（北京分钟数）：与 Python `analytics/rider_dimension.TIME_SLOTS` 逐字对齐（仅用于考勤取数 time_code）。 */
const TIME_SLOTS: Record<number, [number, number, string]> = {
  100: [0, 120, '凌晨1'],
  111: [360, 480, '早餐1'],
  112: [480, 630, '早餐2'],
  120: [630, 810, '午高峰'],
  130: [810, 930, '下午茶1'],
  131: [930, 1050, '下午茶2'],
  140: [1050, 1200, '晚高峰'],
  150: [1200, 1320, '夜宵1'],
  151: [1320, 1440, '夜宵2'],
  2: [0, 0, '休息'],
  9999: [0, 0, '全天'],
};

/** 返回当前北京时间所在的时段码（与 Python `current_slot_code` 同口径）。 */
function currentSlotCode(): number {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  let hit: number | null = null;
  for (const [code, [sm, em]] of Object.entries(TIME_SLOTS)) {
    const c = Number(code);
    if (c === 2 || c === 9999) continue;
    if (sm <= em && sm <= nowMin && nowMin < em) return c;
    if (sm <= nowMin) hit = c;
  }
  return hit ?? 120;
}

/** 把按天的排班目标 rows 展平成「站×日期×时段」一行一条（与 Python `flatten_schedule` 逐字一致）。 */
function flattenSchedule(rows: any[]): any[] {
  const out: any[] = [];
  for (const d of rows || []) {
    const tid = d?.teamId;
    const sdate = d?.shiftDate;
    const tkn = d?.teamKnightNum;
    for (const t of d?.timeList || []) {
      out.push({
        team_id: tid,
        shift_date: sdate,
        team_knight_num: tkn,
        time_code: t?.timeCode,
        time_name: t?.timeName,
        start_time: t?.startTime,
        end_time: t?.endTime,
        actual_num: t?.actualNum,
        predict_num: t?.predictNum,
        predict_order: t?.predictOrder,
        actual_order: t?.actualOrder,
      });
    }
  }
  return out;
}

@Injectable()
export class RefreshAllService {
  private readonly logger = new Logger(RefreshAllService.name);

  constructor(
    private readonly orders: DeliveryFetchService,
    private readonly deliveryStore: DeliveryRealtimeWriterService,
    private readonly raw: RawCacheService,
    private readonly attStore: AttendanceRealtimeStoreService,
    private readonly sched: ScheduleFetchService,
    private readonly att: AttendanceFetchService,
  ) {}

  /** 阶段 0：按指定站点导出运单 → 覆盖写 PG `delivery_realtime` → 递增共享 generation。 */
  async refreshOrders(
    teams: string[],
    date: string,
  ): Promise<{
    ok: boolean;
    total: number;
    hit: number;
    perTeam: { team: string; rows: number; saved: boolean }[];
    /** 抓取返回里实际出现的站点 id（含无 teamId 的 _unknown），用于诊断「配置站 vs 账号可见站」错配。 */
    distinctTeams: string[];
  }> {
    const [startMs, endMs] = dayRangeMs(date);
    this.logger.log(`开始阶段 0：站点 ${teams.join(',')}，日期 ${date}`);

    // 连接器只取数：拿回上游 xlsx 原始字节 → 调用方解析成行再分组落盘。
    const buf = await this.orders.fetchOrders(startMs, endMs, 'trackingFinish', teams);
    const rows = parseXlsxBytes(buf);

    const grouped = new Map<string, OrderRow[]>();
    for (const r of rows) {
      const tid = String(r['teamId'] ?? '_unknown');
      const list = grouped.get(tid);
      if (list) list.push(r);
      else grouped.set(tid, [r]);
    }

    // 只落本批站点，且按 teamScope 覆盖，避免子集刷新抹掉其它站点的实时明细。
    const scope = teams.map(String);
    const scoped = scope.length
      ? rows.filter((r) => scope.includes(String(r['teamId'] ?? '').trim()))
      : rows.filter((r) => String(r['teamId'] ?? '').trim() !== '');
    await this.deliveryStore.replaceDay(date, scoped, scope);

    const perTeam: { team: string; rows: number; saved: boolean }[] = [];
    let hit = 0;
    for (const t of teams) {
      const list = grouped.get(String(t)) || [];
      hit += list.length;
      perTeam.push({ team: String(t), rows: list.length, saved: list.length > 0 });
    }
    const unknown = grouped.get('_unknown')?.length || 0;
    if (unknown) this.logger.warn(`${unknown} 行缺少 teamId，归入 _unknown 不落盘`);

    await this.raw.invalidateResults(scope, date);
    this.logger.log(`阶段 0 完成：全量 ${rows.length} 条，本批站点命中 ${hit} 条，实时表入库 ${scoped.length} 条`);
    return {
      ok: true,
      total: rows.length,
      hit,
      perTeam,
      distinctTeams: [...grouped.keys()],
    };
  }

  /**
   * 排班目标取数 + 展平 + 落盘（原 Python `achievement.compute` 内 `_sched_query`+`_sched_flatten`+`save_raw`，现迁 Nest）。
   *
   * 唯一落点是原始层文件 `runtime/raw/sched_{team}_{date}.json`：Python 计算层与标准达成
   * 播报读同一份数据（2026-12-30 收敛，原先另写一份 `cron_kv std_raw:sched`）。
   */
  async fetchSchedule(
    team: string,
    date: string,
  ): Promise<{ ok: boolean; rows: number }> {
    try {
      const data = await this.sched.query(team, date, date);
      const rows = flattenSchedule(data || []);
      const saved = this.raw.saveRaw('sched', team, rows, date);
      this.logger.log(`排班目标 站点 ${team} 展平 ${rows.length} 行`);
      return { ok: saved, rows: rows.length };
    } catch (e) {
      this.logger.error(`排班目标取数失败 站点 ${team}：${(e as Error).message}`);
      return { ok: false, rows: 0 };
    }
  }

  /**
   * 实时考勤取数 + 落专用表（清空重写）。
   *
   * 唯一写入通道是 `attendance_realtime`（不写 JSON / cron_kv）：Nest 播报与 Python 计算都从该表
   * 读取同一份 payload。写表成功后递增共享 generation，让 Python 进程内结果缓存失效。
   */
  async fetchAttendance(
    team: string,
    date: string,
  ): Promise<{ ok: boolean; tc: number; rows: number }> {
    try {
      const tc = currentSlotCode();
      const json = await this.att.fetchTeam(team, tc);
      const attPayload = buildAttendancePayload(json, tc);
      const riders = attPayload.rows;
      const saved = await this.attStore.replaceSnapshot(team, date, attPayload);
      if (saved) {
        await this.raw.invalidateResults([String(team)], String(date));
      }
      this.logger.log(
        `实时考勤 站点 ${team} 时段 ${tc} 共 ${riders.length} 人${saved ? '（已清空重写入表）' : '（落表跳过）'}`,
      );
      return { ok: saved, tc, rows: riders.length };
    } catch (e) {
      this.logger.error(`实时考勤取数失败 站点 ${team}：${(e as Error).message}`);
      return { ok: false, tc: 0, rows: 0 };
    }
  }
}
