import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { OperationLogService } from './operation-log.service.js';

/**
 * 敏感字段名（大小写不敏感、子串匹配）：命中即把值替换为 '***'。
 * 覆盖登录/改密/重置密码的明文口令、AppSecret、API Key、绑定票据、机器令牌等。
 */
const SENSITIVE_KEYS = [
  'password', 'passwd', 'pwd', 'old_password', 'new_password',
  'secret', 'app_secret', 'appsecret', 'client_secret', 'clientsecret',
  'token', 'access_token', 'refresh_token', 'bind_token', 'bindtoken',
  'api_key', 'apikey', 'api-key', 'auth_token', 'private_key', 'privatekey',
  'credential', 'credentials', 'authorization', 'signature',
];

/** 字段名是否敏感：精确命中或包含敏感词（如 appSecret / x-api-key）。 */
function isSensitiveKey(key: string): boolean {
  const k = key.toLowerCase();
  return SENSITIVE_KEYS.some((s) => k === s || k.includes(s));
}

/**
 * 递归脱敏任意结构中的敏感字段值，返回等深拷贝（不改原对象）。
 * 数组逐项处理；非对象原样返回。
 */
export function redactSensitive(input: unknown, depth = 0): unknown {
  if (depth > 6) return '[deep]';
  if (Array.isArray(input)) return input.map((v) => redactSensitive(v, depth + 1));
  if (input === null || typeof input !== 'object') return input;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    out[k] = isSensitiveKey(k) ? '***' : redactSensitive(v, depth + 1);
  }
  return out;
}

/**
 * 全局操作日志中间件（替代原先的 APP_INTERCEPTOR 实现）。
 *
 * 为什么从「全局拦截器」改成「中间件」：
 * 全局 APP_INTERCEPTOR 会包裹每个路由处理结果 observable，而 @Sse（Server-Sent-Events）
 * 端点返回的是长连接流——拦截器一旦介入，哪怕只是透传（return next.handle()），也会破坏
 * SSE 流的投递（实测：透传仍秒断 → 浏览器「重连中」）。中间件运行在 Express 层、只监听
 * res 的 finish 事件做审计，绝不会触碰响应流本身，因此对 SSE 完全无影响。
 *
 * - actor：取自 AccessGuard 在请求生命周期内挂到 req.actor 的解析结果（finish 时守卫已执行完）。
 * - 仅记录 /api 下的接口；跳过 OPTIONS 预检与 SSE 长连接（EventSource 固定带
 *   Accept: text/event-stream，据此跳过，既不审计也不包裹响应流）。
 * - 请求体与查询串中的敏感字段一律脱敏后再入库：登录 / 改密 / 重置密码的明文口令、
 *   AppSecret、API Key、绑定票据等不得落进 operation_log。
 */
@Injectable()
export class OperationLogMiddleware implements NestMiddleware {
  constructor(private readonly log: OperationLogService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const url = ((req.originalUrl || req.url || '') as string).split('?')[0];
    const method = (req.method || 'GET').toUpperCase();
    if (!url.startsWith('/api')) return next();
    if (method === 'OPTIONS') return next();
    // SSE 长连接：浏览器 EventSource 固定带 Accept: text/event-stream，跳过审计
    if (req.headers.accept === 'text/event-stream') return next();

    const start = Date.now();
    res.on('finish', () => {
      const actor = (req as unknown as { actor?: string }).actor ?? 'anonymous';
      const detail: Record<string, unknown> = { query: redactSensitive(req.query) };
      if (method !== 'GET') {
        try {
          const body = JSON.stringify(redactSensitive(req.body));
          detail.body = body.length > 2000 ? body.slice(0, 2000) + '…(truncated)' : body;
        } catch {
          detail.body = '[unserializable]';
        }
      }
      void this.log.record({
        actor,
        method,
        action: `${method} ${url}`,
        target: url,
        code: (req as unknown as { route?: { path?: string } }).route?.path ?? 'HTTP',
        status: res.statusCode,
        durationMs: Date.now() - start,
        detail,
      });
    });
    next();
  }
}
