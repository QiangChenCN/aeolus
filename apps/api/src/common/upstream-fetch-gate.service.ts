import { Injectable, Logger } from '@nestjs/common';

/**
 * 上游取数全局单飞闸门（进程内）。
 *
 * 前端只读本地后，上游取数只剩后端两类来源：
 *   · 后台固定周期同步（BackgroundSyncSchedulerService）
 *   · 由后台同步调度的历史日补（默认 03:00 / 04:00）
 * 它们会争抢同一个风神会话与异步导出任务，重叠时互相排队甚至报错。
 * 这里提供一把共用的进程内锁：同一时刻只允许一个上游取数作业在跑，
 * 后来者默认跳过（不堆积），由各自调度器的下一轮再试。
 */
@Injectable()
export class UpstreamFetchGateService {
  private readonly logger = new Logger(UpstreamFetchGateService.name);
  private active: string | null = null;
  private startedAt = 0;

  isBusy(): boolean {
    return this.active !== null;
  }

  current(): { label: string | null; started_at: string | null } {
    return {
      label: this.active,
      started_at: this.startedAt > 0 ? new Date(this.startedAt).toISOString() : null,
    };
  }

  /** 抢占闸门；已被占用返回 false。调用方必须在 finally 里调用 release(label)。 */
  acquire(label: string): boolean {
    if (this.active) {
      this.logger.warn(`上游取数闸门忙（${this.active}），${label} 本轮跳过`);
      return false;
    }
    this.active = label;
    this.startedAt = Date.now();
    return true;
  }

  release(label: string): void {
    if (this.active === label) {
      this.active = null;
      this.startedAt = 0;
    }
  }

  /** 包裹一次上游取数：抢占成功才执行 fn，否则返回 null（不执行）。 */
  async runExclusive<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
    if (!this.acquire(label)) return null;
    try {
      return await fn();
    } finally {
      this.release(label);
    }
  }
}
