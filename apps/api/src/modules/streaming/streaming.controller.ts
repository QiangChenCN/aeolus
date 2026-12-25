import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Controller, Req, Sse } from '@nestjs/common';
import { Observable } from 'rxjs';
import { MessageEvent } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from '../auth/auth.service.js';
import { requestActor } from '../../common/perm-request.util.js';
import { StreamingService } from './streaming.service.js';

@Controller('api')
export class StreamingController {
  constructor(
    private readonly streaming: StreamingService,
    private readonly auth: AuthService,
  ) {}

  /** SSE 端点：前端 EventSource('/api/events?token=...') 只收系统广播 + 自己的任务事件。 */
  @RequirePerm('view')
  @Sse('events')
  events(@Req() req: Request): Observable<MessageEvent> {
    const actor = requestActor(this.auth, req);
    const owner = actor === 'machine' || actor === 'system' || actor === 'anonymous'
      ? undefined
      : actor;
    return this.streaming.subscribe(owner || '__global__');
  }
}
