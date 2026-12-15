/**
 * H1：原单一 BiController（790 行 / 100 路由）按原注册顺序拆成六个控制器。
 * 本文件保留为兼容入口，统一导出拆分后的控制器；路由面由
 * bi-route-surface.spec.ts 逐条锁定。
 */
export { BiCoreController } from './bi-core.controller';
export { BiQueryController } from './bi-query.controller';
export { BiVisualController } from './bi-visual.controller';
export { BiAlertController } from './bi-alert.controller';
export { BiGovernanceController } from './bi-governance.controller';
export { BiOpenApiAdminController } from './bi-openapi-admin.controller';
