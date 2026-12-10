# Aeolus BI 运维与性能参考（Phase 9）

工作台入口：`BI 工作台 → 运维`（`/bi/ops`）。

## J1 查询缓存

- 表 `bi_cache`：仅保存 `query_hash → result_ref(JSONL) → expires_at`，数据文件在
  `apps/api/runtime/bi-results/*.jsonl`。
- 缓存键包含：AST、用户、角色、数据范围、敏感数据标识、RLS 规则、schema 版本常量。
  不同身份即使查询相同也不会互相命中。
- TTL 由 `BI_CACHE_TTL_SECONDS` 控制（默认 3600s，范围 30–86400）。
- 命中时不重新执行 SQL，写 `query.cache_hit` 审计与查询历史。
- 数据集更新/删除、RLS 增删时自动失效对应数据集缓存及预聚合结果。
- 端点：`GET /api/bi/ops/cache/stats`、`POST /api/bi/ops/cache/clear`、
  `POST /api/bi/ops/cache/invalidate/:datasetId`（后两项需 `bi:admin`）。

## J2 预聚合

- 规则表 `bi_preagg_rule`，结果表 `bi_preagg_result(rule_id,bucket,value)`，按主键 UPSERT 幂等。
- Worker 每 5s 扫描到期规则，按 `idempotency_key=preagg:<id>` 入队，避免重复执行。
- 执行链路：`BiQueryService.run`（权限/RLS）→ Python 8900 `/api/bi/preagg` 纯计算 → 结果落库。
  Python 侧再做一次 `x-scope` 防御。
- 端点：`/api/bi/ops/preagg/rules` CRUD、`/:id/toggle`、`/:id/refresh`、`/:id/results`。

## J3 索引

- 已为 BI 元数据表补齐 `bi_cache(dataset_id/expires_at)`、`bi_query_history(created_at/elapsed_ms)`、
  `bi_audit(action,created_at)`、`bi_preagg_rule(enabled,next_run_at)`、`bi_job(status,locked_at)` 索引。
- `POST /api/bi/ops/explain` 仅接受单条 `SELECT`，返回 JSON 执行计划与“顺序扫描 + Filter”索引建议；
  **不自动创建业务表索引**，需人工评估读收益与写入成本。

## J4 Worker 高可用与幂等

- `bi_job` 增加 `idempotency_key`（部分唯一索引）与 `locked_by`；抢占记录 worker ID，
  失败/回收时清空锁。
- `attempts` 递增 + 指数退避重试；`locked_at` 超过 5 分钟的任务由其它 worker 自动回收。
- `/api/bi/worker/status` 展示心跳、待执行数及各 worker 持锁数。

## J5 监控与健康

- `GET /api/bi/ops/status`：phase、环境、运行时长、缓存统计、队列状态、预聚合规则数、近 24h 慢查询/错误数。
- `GET /api/bi/ops/slow-queries`：耗时超过 1s 的查询历史。
- 所有 BI 读写沿用 `bi_audit`；`manage.sh status/restart` 仍是本地服务健康入口。

## J6 多环境与迁移

| 环境 | 配置 | 说明 |
|---|---|---|
| dev | 本地 `.env` + `scripts/manage.sh` | 8787 API / 8900 compute / worker / bi-worker / web / mobile |
| prod | GitHub Actions + systemd | 推送 main 后自动构建部署；凭据文件不进 git |

- 幂等 DDL 在 `apps/api/src/modules/bi/bi-schema.ts`，应用启动时自动执行。
- 也可单独执行：`node apps/api/scripts/bi-migrate.mjs`（从同一份 DDL 提取，避免漂移）。
- 备份：`bash scripts/bi-backup.sh`（保留 14 天，输出 `apps/api/runtime/backups/bi_*.sql`）。
- 恢复：`bash scripts/bi-restore.sh <备份文件>`（会覆盖同主键数据，需人工确认）。

## J7 显示偏好与压测

- BI 工作台头部可切换语言（zh-CN/en-US）、时区（Asia/Shanghai/UTC/Tokyo）、主题（light/dark）。
  偏好存浏览器 `localStorage`，深色主题通过 `html[data-bi-theme=dark]` 覆盖 Element Plus 变量。
- 压测脚本：

```bash
BI_API_KEY=bi_xxx BASE_URL=http://localhost:8787 \
BI_PATH=/api/v1/bi/health BI_DURATION_SEC=10 BI_CONCURRENCY=5 \
node scripts/bi-loadtest.mjs
```

输出请求数、RPS、p50/p95/p99 与错误分布；也可用 `BI_METHOD=POST BI_BODY='{...}'` 压查询接口。

## 验收对照

- 核心看板秒级响应：缓存命中直接返回；慢查询可在运维页定位并用 EXPLAIN 评估索引。
- 可观测：状态、慢查询、审计、worker 心跳齐备。
- 可恢复：BI 元数据可备份/恢复；DDL 幂等迁移可重复执行。
- 可迁移：dev/prod 配置边界明确，运行时产物与凭据不进 git。
