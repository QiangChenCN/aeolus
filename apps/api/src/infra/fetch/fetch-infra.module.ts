import { Module } from '@nestjs/common';

import { AeolusCookieService } from './creds/aeolus-cookie.service';
import { AeolusLoginService } from './creds/aeolus-login.service';
import { AeolusCredentialsService } from './creds/aeolus-credentials.service';
import { CredentialVaultService } from './creds/credential-vault.service';
import { UserCredentialStoreService } from './creds/user-credential-store.service';
import { SourceConfigStoreService } from './source-config/source-config-store.service';
import { SourceConfigRuntimeService } from './source-config/source-config-runtime.service';
import { TeamsFetchService } from './sources/teams-fetch.service';

/**
 * 取数基座的最低层模块（破解 AuthModule ↔ FetchModule 循环依赖）。
 *
 * 背景：AuthModule 仅为 `/api/data-perms` 的站点名称复用 TeamsFetchService，
 * 而 FetchModule 的控制器/刷新器又依赖 AuthService / DataPermService，
 * 双方此前靠 forwardRef 互为环。TeamsFetchService 的依赖闭包只涉及全局模块
 * （RootConfigModule 的 ConfigService、@Global 的 PgService），与 Auth 无关，
 * 故把这段"凭证/站点目录/源配置基座"下沉为独立模块，由 Auth 与 Fetch 各自单向依赖。
 *
 * 约定：这些 provider 只在此处声明一次（不要在 FetchModule 重复 provider，
 * 否则会出现两个 cookie 缓存 / 两个源配置运行时缓存）。FetchModule 通过
 * imports + exports 把它们透传给原有 15 个 import 方，外部调用方零改动。
 */
const PROVIDERS = [
  AeolusCookieService,
  AeolusLoginService,
  AeolusCredentialsService,
  CredentialVaultService,
  UserCredentialStoreService,
  SourceConfigStoreService,
  SourceConfigRuntimeService,
  TeamsFetchService,
];

@Module({
  providers: PROVIDERS,
  exports: PROVIDERS,
})
export class FetchInfraModule {}
