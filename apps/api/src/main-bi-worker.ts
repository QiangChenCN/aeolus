import { NestFactory } from '@nestjs/core';
import { BiWorkerModule } from './modules/bi/bi-worker.module.js';

/**
 * BI 调度 worker 进程入口（告警求值 + 定时报表 + 通知）。
 *
 * 不监听 HTTP，仅靠 BiSchedulerService 的定时器保活；
 * 由 systemd aeolus-bi-worker.service 以 `node dist/src/main-bi-worker` 拉起。
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(BiWorkerModule, {
    logger: ['log', 'warn', 'error'],
  });
  app.enableShutdownHooks();
  await app.init();
}

void bootstrap();
