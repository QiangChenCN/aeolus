import { Module } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { DataPermService } from './data-perm.service.js';
import { AuthController } from './auth.controller.js';
import { AccountController } from './account.controller.js';
import { AdminController } from './admin.controller.js';
import { DingtalkSsoService } from './dingtalk-sso.service.js';
import { AuthStoreService } from './auth-store.service.js';
import { CaptchaService } from './captcha.service.js';
import { FetchInfraModule } from '../../infra/fetch/fetch-infra.module.js';

@Module({
  // /api/data-perms 需要站点「名称」：复用 TeamsFetchService（全量、未过滤）。
  // 该服务连同凭证/源配置基座已下沉到 FetchInfraModule，与 FetchModule 解环：
  // AuthModule 只依赖最低层 FetchInfraModule，FetchModule 单向依赖 AuthModule，无 forwardRef。
  imports: [FetchInfraModule],
  controllers: [AuthController, AccountController, AdminController],
  // AuthStoreService：RBAC 五份状态（账号/角色/策略/会话/审计）的持久层，已迁往 PostgreSQL
  providers: [AuthService, AuthStoreService, DataPermService, DingtalkSsoService, CaptchaService],
  exports: [AuthService, AuthStoreService, DataPermService, DingtalkSsoService, CaptchaService],
})
export class AuthModule {}
