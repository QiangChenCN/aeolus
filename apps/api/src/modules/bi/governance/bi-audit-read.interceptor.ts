import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';
import { BiAuditService } from './bi-audit.service.js';

/**
 * 补齐「所有 BI 元数据读取都写 bi_audit」：只拦截 GET，
 * 写操作由各 service 记语义化审计；审计端点自身与心跳不重复记录。
 */
@Injectable()
export class BiAuditReadInterceptor implements NestInterceptor {
  constructor(private readonly audit: BiAuditService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (req.method !== 'GET') return next.handle();
    const route = String((req as any).route?.path || req.path || '');
    if (route.includes('/audit') || route.includes('/worker/status')) return next.handle();

    const actor = String((req as any)?.user?.user || 'system');
    const started = Date.now();
    const record = (status: 'ok' | 'error'): void => {
      void this.audit.record({
        username: actor,
        action: `bi.read.${status}`,
        objectType: 'bi',
        objectId: route,
        detail: { method: req.method, route, elapsedMs: Date.now() - started },
      });
    };
    return next.handle().pipe(
      tap({ next: () => record('ok'), error: () => record('error') }),
    );
  }
}
