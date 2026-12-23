import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';

/** 手动刷新冷却时长（秒）。前端 / 后端共用同一常量口径。 */
export const REFRESH_COOLDOWN_SEC = 60;
const COOLDOWN_FILE = 'assessment-refresh-cooldown.json';

/**
 * 考核看板「手动刷新」冷却状态（持久化）。
 *
 * 为什么需要它：手动刷新按钮触发后端重新计算取数，需限制频率（1 分钟）。
 * 冷却时间戳落盘到 `apps/api/runtime/assessment-refresh-cooldown.json`，因此：
 *   · 后端是权威（点击时校验，无法被前端绕过）；
 *   · 页面刷新（reload）后前端重新拉取剩余时间，冷却不失效；
 *   · 前端读秒只是本地倒数，初始值来自后端，前后端口径一致。
 *
 * 注意：仅「手动刷新」走冷却（manual=true）。自动轮询（manual 缺省 false）跳过冷却，
 * 避免自动取数被自己写入的时间戳反噬。
 */
@Injectable()
export class AssessmentCooldownService {
  private readonly logger = new Logger(AssessmentCooldownService.name);
  private readonly file: string;
  /** 同一进程内正在进行的手动刷新：防止并发请求同时通过冷却检查。 */
  private pending = false;

  constructor(private readonly config: ConfigService) {
    const root = path.resolve(
      this.config.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..'),
    );
    this.file = path.join(root, 'apps', 'api', 'runtime', COOLDOWN_FILE);
  }

  /** 当前剩余冷却秒数（向上取整，≥0）。 */
  remainingSec(): number {
    const last = this.readLast();
    if (!last) return 0;
    const elapsed = (Date.now() - last) / 1000;
    return Math.max(0, Math.ceil(REFRESH_COOLDOWN_SEC - elapsed));
  }

  inCooldown(): boolean {
    return this.remainingSec() > 0;
  }

  /** 同一进程内是否有手动刷新在途（供 429/冷却响应区分「在途」与「冷却中」）。 */
  isPending(): boolean {
    return this.pending;
  }

  /**
   * 尝试占用一次手动刷新：冷却中或已有刷新在途则拒绝。
   * 调用方必须在结束时（成功/失败）调用 finish，避免标记悬挂。
   */
  tryBegin(): boolean {
    if (this.pending || this.inCooldown()) return false;
    this.pending = true;
    return true;
  }

  /** 结束占用；仅成功时写入冷却时间戳，取数失败不冷却。 */
  finish(success: boolean): void {
    if (!this.pending) return;
    this.pending = false;
    if (success) this.mark();
  }

  /** 记录一次「手动刷新成功」时刻（原子覆盖写）。取数失败不调用，避免失败也被冷却。 */
  mark(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ last_manual_refresh_ms: Date.now() }),
        'utf-8',
      );
      fs.renameSync(tmp, this.file);
    } catch (e) {
      this.logger.warn('刷新冷却状态写失败：' + (e as Error).message);
    }
  }

  /** 供 GET 端点返回，用于前端页面加载时恢复读秒；含权威到期时刻与服务端时钟，供前端对齐读秒。 */
  status() {
    const last = this.readLast();
    const now = Date.now();
    return {
      cooldown_sec: REFRESH_COOLDOWN_SEC,
      remaining_sec: this.remainingSec(),
      last_refresh_ms: last,
      /** 冷却绝对到期时刻（epoch ms，服务端时钟）；无冷却时为 0。 */
      cooldown_until_ms: last ? last + REFRESH_COOLDOWN_SEC * 1000 : 0,
      server_time_ms: now,
      pending: this.pending,
    };
  }

  private readLast(): number | null {
    try {
      if (!fs.existsSync(this.file)) return null;
      const j = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      return typeof j.last_manual_refresh_ms === 'number'
        ? j.last_manual_refresh_ms
        : null;
    } catch {
      return null;
    }
  }
}
