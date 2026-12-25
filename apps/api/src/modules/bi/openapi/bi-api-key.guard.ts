import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { BiApiKeyService } from './bi-api-key.service.js';

/** 开放 API 专用闸门：验证 BI API Key 并挂到请求上，供 scope/审计使用。 */
@Injectable()
export class BiApiKeyGuard implements CanActivate {
  constructor(private readonly keys: BiApiKeyService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const headerKey = String(req.headers['x-api-key'] || req.headers['x-bi-api-key'] || '');
    const bearer = String(req.headers['authorization'] || '').replace(/^Bearer\s+/i, '');
    const token = headerKey || (bearer.startsWith('bi_') ? bearer : '');
    if (!token) throw new UnauthorizedException('BI API Key required (X-API-Key / X-BI-API-Key / Bearer)');
    const verified = await this.keys.verify(token);
    if (!verified) throw new UnauthorizedException('invalid, expired, revoked or rate-limited BI API Key');
    (req as any).biApiKey = verified;
    return true;
  }
}
