import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { Body, Controller, Get, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service.js';
import { extractToken } from '../../common/token.util.js';

// account/change-pw 与 auth/* 不同前缀，单独成控制器（避免与 @Controller('api/auth') 冲突）。
@Controller('api')
export class AccountController {
  constructor(private readonly auth: AuthService) {}

  /** 密码输入相关规则（仅 allow_paste）：任何已登录用户自助改密时都需要，故用 self 权限。 */
  @RequirePerm('self')
  @Get('account/password-rules')
  passwordRules() {
    return { ok: true, allow_paste: this.auth.getPolicy().allow_paste };
  }

  @RequirePerm('self')
  @Post('account/change-pw')
  changePw(@Body() b: { old_password?: string; new_password?: string }, @Req() req: Request) {
    const token = extractToken(req);
    const s = this.auth.getSession(token);
    if (!s) return { ok: false, error: 'unauthorized' };
    try {
      this.auth.changePassword(s.user, b.old_password || '', b.new_password || '', token);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }
}
