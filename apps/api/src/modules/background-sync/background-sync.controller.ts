import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Body, Controller, Get, Post } from '@nestjs/common';
import { BackgroundSyncSchedulerService } from './background-sync-scheduler.service.js';

/**
 * 定时取数作业的只读状态、周期设置与手动触发入口。
 * 「自动任务」页消费 GET /api/background-sync 展示全部作业清单、间隔设置与运行记录。
 */
@Controller('api/background-sync')
export class BackgroundSyncController {
  constructor(private readonly scheduler: BackgroundSyncSchedulerService) {}

  @RequirePerm('view')
  @Get()
  status() {
    return this.scheduler.getStatus();
  }

  /** 手动立即执行一个同步作业（应急补跑，权限同手动刷新）。 */
  @RequirePerm('data:refresh')
  @Post('run')
  run(@Body() b: { job_key?: string }) {
    return this.scheduler.runNow(String(b?.job_key || ''));
  }

  /** 热调整某作业的刷新间隔（秒）；intervalSec 传 null 恢复默认。 */
  @RequirePerm('data:auto-refresh')
  @Post('interval')
  setInterval(@Body() b: { job_key?: string; intervalSec?: number | null }) {
    return this.scheduler.setIntervalSec(String(b?.job_key || ''), b?.intervalSec ?? null);
  }

  /** 热调整某作业的开始时间（北京时间 HH:MM）；startTime 传 null 恢复默认。 */
  @RequirePerm('data:auto-refresh')
  @Post('start-time')
  setStartTime(@Body() b: { job_key?: string; startTime?: string | null }) {
    return this.scheduler.setStartTime(String(b?.job_key || ''), b?.startTime ?? null);
  }
}
