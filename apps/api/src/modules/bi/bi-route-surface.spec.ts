import { RequestMethod } from '@nestjs/common';
import EXPECTED from './bi-route-surface.json' with { type: 'json' };
import {
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { MetadataScanner } from '@nestjs/core/metadata-scanner.js';
import { REQUIRE_PERM_KEY } from '../../common/decorators/require-perm.decorator.js';
import { BiAlertController } from './bi-alert.controller.js';
import { BiCoreController } from './bi-core.controller.js';
import { BiGovernanceController } from './bi-governance.controller.js';
import { BiOpenApiAdminController } from './bi-openapi-admin.controller.js';
import { BiQueryController } from './bi-query.controller.js';
import { BiVisualController } from './bi-visual.controller.js';
import { BiAuditReadInterceptor } from './governance/bi-audit-read.interceptor.js';

/**
 * H1 行为锁定：原 BiController 的 100 条路由拆分到六个控制器后，
 * 完整路由面、每条权限、类级前缀与审计读拦截器必须逐字不变。
 * 夹具 bi-route-surface.json 由拆分前的装饰器元数据生成。
 */
const CONTROLLERS = [
  BiCoreController,
  BiQueryController,
  BiVisualController,
  BiAlertController,
  BiGovernanceController,
  BiOpenApiAdminController,
] as const;

const VERBS: Record<number, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
};

describe('BI 控制器拆分护栏', () => {
  function collect(): string[] {
    const scanner = new MetadataScanner();
    const out: string[] = [];
    for (const cls of CONTROLLERS) {
      const prefix = Reflect.getMetadata(PATH_METADATA, cls) as string | undefined;
      expect(prefix).toBe('api/bi');

      const interceptors = Reflect.getMetadata(INTERCEPTORS_METADATA, cls) as unknown[] | undefined;
      expect(interceptors).toBeDefined();
      expect(interceptors).toContain(BiAuditReadInterceptor);

      for (const name of scanner.getAllMethodNames(cls.prototype)) {
        const fn = (cls.prototype as unknown as Record<string, unknown>)[name];
        if (typeof fn !== 'function') continue;
        const sub = Reflect.getMetadata(PATH_METADATA, fn) as string | undefined;
        if (sub === undefined) continue;
        const method = Reflect.getMetadata(METHOD_METADATA, fn) as RequestMethod;
        const perm = Reflect.getMetadata(REQUIRE_PERM_KEY, fn) as string | undefined;
        expect(perm).toBeTruthy();
        // @Get() 的 PATH_METADATA 是 '/'，与空子路径拼会成双斜杠；按实际路由归一化。
        const full = `/${prefix}/${sub || ''}`.replace(/\/{2,}/g, '/');
        out.push(`${VERBS[method]} ${full} -> ${perm}`);
      }
    }
    return out;
  }

  it('100 条路由的方法、路径与权限与拆分前完全一致', () => {
    expect(collect()).toEqual(EXPECTED);
  });

  it('六个控制器均无重复路由', () => {
    const routes = collect();
    expect(new Set(routes).size).toBe(routes.length);
  });
});
