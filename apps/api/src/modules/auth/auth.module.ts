import { forwardRef, Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { DataPermService } from './data-perm.service';
import { AuthController } from './auth.controller';
import { AccountController } from './account.controller';
import { AdminController } from './admin.controller';
import { DingtalkSsoService } from './dingtalk-sso.service';
import { AuthStoreService } from './auth-store.service';
import { FetchModule } from '../../infra/fetch/fetch.module';

@Module({
  // /api/data-perms 需要站点「名称」：直接复用 Nest 的 TeamsFetchService（全量、未过滤），
  // 不再经 ComputePort 打已下线的 Python /api/teams。FetchModule 反向依赖 AuthModule，故用 forwardRef。
  imports: [forwardRef(() => FetchModule)],
  controllers: [AuthController, AccountController, AdminController],
  // AuthStoreService：RBAC 五份状态（账号/角色/策略/会话/审计）的持久层，已迁往 PostgreSQL
  providers: [AuthService, AuthStoreService, DataPermService, DingtalkSsoService],
  exports: [AuthService, AuthStoreService, DataPermService, DingtalkSsoService],
})
export class AuthModule {}
