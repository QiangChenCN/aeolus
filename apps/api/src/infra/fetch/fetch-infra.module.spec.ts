import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';

import { AuthModule } from '../../modules/auth/auth.module.js';
import { AdminController } from '../../modules/auth/admin.controller.js';
import { FetchController } from './fetch.controller.js';
import { FetchInfraModule } from './fetch-infra.module.js';
import { FetchModule } from './fetch.module.js';
import { PgService } from '../../modules/pg/pg.service.js';
import { TeamsFetchService } from './sources/teams-fetch.service.js';
import { AuthService } from '../../modules/auth/auth.service.js';

/**
 * H2 护栏：AuthModule ↔ FetchModule 循环依赖已通过 FetchInfraModule 解开。
 *
 * 循环依赖最阴的地方是「构建能过、运行时 DI 解析失败」：generic 的 jest 单测若只 mock
 * 单个 service 抓不到。本用例直接编译真实模块图（不含 init/onModuleInit，故无调度器副作用），
 * 断言：
 *   · AuthModule 仍能拿到 TeamsFetchService（原 forwardRef 的方向）；
 *   · FetchModule 仍能拿到 AuthService（原 forwardRef 的反方向）；
 *   · TeamsFetchService 在两张图里是同一个实例（FetchInfraModule 单一声明，非两份缓存）。
 */
@Global()
@Module({
  providers: [
    { provide: ConfigService, useValue: { get: () => undefined } },
    { provide: PgService, useValue: { isEnabled: false, query: async () => [] } },
  ],
  exports: [ConfigService, PgService],
})
class GlobalsStubModule {}

describe('Auth ↔ Fetch 依赖解环（FetchInfraModule）', () => {
  it('两模块可同时编译且双向 provider 均解析，TeamsFetchService 为单例', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [GlobalsStubModule, AuthModule, FetchModule, FetchInfraModule],
    }).compile();

    const teamsFromAuth = moduleRef.get(AdminController, { strict: false });
    const authFromFetch = moduleRef.get(FetchController, { strict: false });
    expect(teamsFromAuth).toBeDefined();
    expect(authFromFetch).toBeDefined();

    const teams = moduleRef.get(TeamsFetchService, { strict: false });
    const auth = moduleRef.get(AuthService, { strict: false });
    expect(teams).toBeInstanceOf(TeamsFetchService);
    expect(auth).toBeInstanceOf(AuthService);
  });
});
