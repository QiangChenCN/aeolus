# 全自研 BI 实施规格（AI 可执行版）

> 创建日期：2026-12-10
>
> 适用范围：`/home/chenqiang/aeolus`
>
> 目标：在本仓库内全自研一套覆盖 A–L 全部能力域的 BI 系统，不引入 Metabase / Superset 等现成 BI 产品。
>
> 本文定位：**未来接手的 AI 照着就能直接开工**，不是概念介绍。
>
> 架构变更（用户决策 2026-12-10）：BI **不另起 `apps/bi` 应用或独立端口**，作为主站 `apps/web/src/features/bi/` 的功能模块集成；前端路由 `/bi`，API 前缀 `/api/bi`。本文 2.1 / 7 节中 `apps/bi` 相关落点作废，其余契约与安全约束不变。

---

## 0. 使用说明（未来接手先读）

### 0.1 每次开工的固定流程

1. 读本文全文。
2. 执行 `git status --short`，确认没有未提交的用户改动被误伤。
3. 按本文 Phase 顺序推进，不要跳阶段。
4. 每个阶段结束必须：本地构建通过 + 本地实测通过 + `bash scripts/manage.sh status` 全绿。
5. 只做代码与本地验证；**绝不主动 commit / push**。
6. 服务器操作（systemd、nginx、部署）只给命令，由用户执行；AI 不 SSH。
7. 任何新增 npm 依赖必须先得到用户明确同意；任何系统级软件安装一律先停下询问。

### 0.2 绝对不要做的事

- 不要把原始 SQL 直接暴露给前端；SQL 编辑器也必须走只读账号 + 超时 + 审计。
- 不要绕过统一查询编译引擎直接查表，否则 RLS / x-scope 会被穿透。
- 不要把 BI 塞进 `apps/web/src/features/`，会撞架构检查且后续难以独立演进。
- 不要在未获同意时 `pnpm add` / `npm install -g` / `apt install` / 下载浏览器或运行时。
- 不要主动提交、推送、登录服务器、改 `/etc/nginx` 或 systemd。
- 不要读取或输出凭据文件内容（`.env`、`cookie.txt`、token 文件等）。

---

## 1. 已核实的仓库事实（不要重新猜）

| 事实 | 证据 / 路径 |
|---|---|
| monorepo，`pnpm-workspace.yaml` 含 `apps/*`、`packages/*` | `/home/chenqiang/aeolus/pnpm-workspace.yaml` |
| 现有应用：`api`(8787) / `web`(5173) / `mobile` / `shared` | `apps/` |
| 后端包名 `aeolus-workbench-backend`，构建 `nest build` | `apps/api/package.json` |
| 前端包名 `aeolus-workbench-web`，Vite 构建到 `apps/web/dist` | `apps/web/package.json`、`apps/web/vite.config.js` |
| Python 计算服务 8900，独立工程，不在 pnpm workspace | `services/compute/` |
| 主存储 PostgreSQL，连接串在仓库根 `.env` | 现有 store 的 `OnModuleInit` 自动建表 |
| 统一字段字典在 `@aeolus/shared` | `packages/shared/src/field-map.ts` |
| 前端运行时共享层是另一个路径 `@shared` | `apps/shared/src/` |
| 前端**没有任何图表库** | `apps/web/package.json` dependencies 只有 Vue/Element Plus/Pinia/vue-router/OTel/mitt |
| 唯一数据图形是天气页一次性 SVG | `apps/web/src/features/weather-forecast/WeatherForecastView.vue:92-118` |
| 主看板形态是 `el-statistic` + `el-table`，无通用筛选/图表组件 | `apps/web/src/features/assessment-board/RealtimeMonitorView.vue` |
| 权限与数据权限在 Nest | `apps/api/src/common/guards/access.guard.ts`、`apps/api/src/modules/auth/data-perm.service.ts` |
| x-scope 由 Nest 注入，Python 侧 fail-closed | `apps/api/src/modules/proxy/proxy.controller.ts`、`services/compute/compute_api/handlers.py` |
| 8787 → 8900 代理已打通 | `apps/api/src/modules/compute/adapters/python-compute.adapter.ts` |
| 架构检查禁止 feature 间互引 | `apps/web/scripts/check-arch.mjs`、`apps/api/scripts/check-arch.mjs` |
| 本地服务统一用 `bash scripts/manage.sh`（start/stop/restart/status） | `scripts/manage.sh` |
| 部署由 GitHub Actions 接管 | `.github/workflows/deploy-backend.yml` |
| 服务器只允许给命令，不代为操作 | 项目约定 / `docs/CONSTRAINTS.md` |

---

## 2. 目标架构与文件落点

### 2.1 目录结构（按此创建）

```text
apps/bi/                              # 新增独立前端应用
  package.json                        # name: aeolus-bi
  vite.config.js                      # base /bi/，代理 /api 到 8787
  index.html
  src/main.js
  src/router/index.js                 # /bi 下所有页面路由
  src/stores/                         # Pinia：dataset/query/chart/dashboard/user
  src/api/                            # 统一请求封装，复用 @shared/api 的 token 逻辑
  src/components/
    FilterBar.vue
    ChartRenderer.vue
    DataTable.vue
    QueryBuilder.vue
    DashboardGrid.vue
    CodeEditor.vue                    # 依赖 CodeMirror，需用户确认
    PivotTable.vue
  src/features/
    datasource/                       # A1-A8
    dataset/                          # B1-B9
    query/                            # C1-C10
    chart/                            # D1-D10
    dashboard/                        # E1-E11
    alert/                            # F1-F7
    governance/                       # G/H
    embed/                            # I
    ai/                               # K
    dataapp/                          # L

apps/api/src/modules/bi/              # 新增后端主模块
  bi.module.ts
  bi.controller.ts                    # 统一挂 /api/bi/*
  datasource/
  dataset/
  query/
  chart/
  dashboard/
  alert/
  scheduler/
  perm/
  governance/
  embed/
  ai/
  api/
  bi-schema.ts                        # OnModuleInit 创建 bi_* 表
  bi-query-compiler.ts                # 查询 AST → 参数化 SQL
  bi-rls.ts                           # 行/列级安全注入
  bi-audit.ts

apps/api/src/main-bi-worker.ts        # 新增 worker 入口
services/compute/analytics/domains/bi/  # 重聚合/透视/预计算
packages/shared/src/bi/               # 跨前后端共享契约
  query.ts
  chart.ts
  dashboard.ts
  dataset.ts
  index.ts

scripts/manage.sh                     # 增加 bi-worker 启停与健康检查
.github/workflows/deploy-backend.yml  # 增加 apps/bi 构建与 dist 同步
deploy/nginx-aeolus.conf              # 增加 location /bi/ 指向 Nest 托管
deploy/aeolus-bi-worker.service       # 新增 systemd unit（只写文件，不上服务器）
```

### 2.2 URL 与权限约定

| 项 | 约定 |
|---|---|
| 前端路由前缀 | `/bi` |
| 页面路由 meta.kind | `biDatasource` / `biDataset` / `biQuery` / `biChart` / `biDashboard` / `biAlert` / `biGovernance` / `biEmbed` / `biAI` / `biDataApp` |
| API 前缀 | `/api/bi/*` |
| 新增权限点 | `bi:view`（查看）、`bi:edit`（编辑内容）、`bi:admin`（管理数据源/权限） |
| 权限点注册位置 | `apps/api/src/modules/auth/permissions.ts` |
| 数据权限 | 所有查询接口必须叠加现有 `x-scope` + BI 自己的 RLS 规则 |
| 菜单注册 | `apps/web/src/components/layout/AppSide.vue` 和 `apps/shared/src/utils/nav.js` 增加 BI 入口，跳 `/bi` |

> 注意：`apps/bi` 是独立应用，不走 `apps/web` 的 router/AppSide。但现有主站侧栏需要一个入口跳到 `/bi`，所以 `AppSide.vue` / `nav.js` 仍要改一个跳转项；不要在 `apps/web/src/features/` 下建 BI 页面。

---

## 3. 数据契约（Phase 0 必须先定稿）

### 3.1 查询 AST（前后端唯一契约）

文件：`packages/shared/src/bi/query.ts`

```ts
export type BiAgg = 'sum' | 'avg' | 'count' | 'count_distinct' | 'min' | 'max' | 'median';
export type BiFilterOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in' | 'like' | 'is_null' | 'not_null' | 'between';

export interface BiFilter {
  field: string;
  op: BiFilterOp;
  value?: unknown;
  value2?: unknown;
}

export interface BiMetric {
  field: string;
  agg: BiAgg;
  alias?: string;
}

export interface BiTimeWindow {
  field: string;
  granularity: 'minute' | 'hour' | 'day' | 'week' | 'month' | 'quarter' | 'year';
  from?: string;
  to?: string;
}

export interface BiSort {
  field: string;
  direction: 'asc' | 'desc';
}

export interface BiQuery {
  datasetId: string;
  dimensions: string[];
  metrics: BiMetric[];
  filters: BiFilter[];
  time?: BiTimeWindow;
  sort: BiSort[];
  limit: number;      // 默认 1000，硬上限 10000
  offset: number;
  distinct?: boolean;
}

export interface BiQueryResult {
  columns: { name: string; label: string; type: string }[];
  rows: Record<string, unknown>[];
  total: number;
  truncated: boolean;
  elapsedMs: number;
  cacheHit: boolean;
}
```

规则：

- 前端只能发 `BiQuery`，**不能发 SQL 字符串**给 `/api/bi/query/run`。
- SQL 编辑器发的原生 SQL 走单独端点 `/api/bi/query/sql`，且必须用只读数据库账号。
- `limit` 后端强制封顶；`offset` 必须为正整数。

### 3.2 图表配置

文件：`packages/shared/src/bi/chart.ts`

```ts
export type BiChartType =
  | 'line' | 'bar' | 'area' | 'pie' | 'donut' | 'scatter' | 'bubble'
  | 'heatmap' | 'boxplot' | 'funnel' | 'gauge' | 'progress' | 'waterfall'
  | 'sankey' | 'treemap' | 'map' | 'table' | 'pivot' | 'number' | 'combo';

export interface BiChartConfig {
  type: BiChartType;
  xField?: string;
  yFields: string[];
  seriesField?: string;
  title?: string;
  legend?: boolean;
  tooltip?: boolean;
  color?: string[];
  thresholds?: { field: string; value: number; color: string }[];
  format?: Record<string, string>;
  options?: Record<string, unknown>;  // ECharts 原生扩展
}

export interface BiChart {
  id: string;
  name: string;
  queryId: string;
  config: BiChartConfig;
  owner: string;
  createdAt: string;
  updatedAt: string;
}
```

### 3.3 仪表盘配置

文件：`packages/shared/src/bi/dashboard.ts`

```ts
export interface BiDashboardFilter {
  id: string;
  name: string;
  field: string;
  op: BiFilterOp;
  defaultValue?: unknown;
  appliesTo: string[];   // chart item ids
}

export interface BiDashboardItem {
  id: string;
  type: 'chart' | 'table' | 'text' | 'filter' | 'action';
  chartId?: string;
  queryId?: string;
  title?: string;
  content?: string;
  layout: { x: number; y: number; w: number; h: number };
}

export interface BiDashboardConfig {
  id: string;
  name: string;
  items: BiDashboardItem[];
  filters: BiDashboardFilter[];
  layoutMode: 'grid' | 'free';
  theme?: string;
  version: number;
}
```

### 3.4 数据集元数据

文件：`packages/shared/src/bi/dataset.ts`

```ts
export type BiFieldKind = 'dimension' | 'metric' | 'time';
export type BiDataSourceType = 'postgresql' | 'mysql' | 'clickhouse' | 'api' | 'csv' | 'json';

export interface BiFieldMeta {
  name: string;
  label: string;
  kind: BiFieldKind;
  dataType: string;
  agg?: BiAgg;
  expr?: string;
  format?: string;
  sensitive?: boolean;
  group?: string;
}

export interface BiDatasetMeta {
  id: string;
  datasourceId: string;
  name: string;
  sourceRef: string;       // 表名 / 视图名 / API 路径
  fields: BiFieldMeta[];
  relations?: { field: string; toDataset: string; toField: string; type: '1:1' | '1:N' | 'N:N' }[];
  yaml?: string;           // 语义层 as code 导出
}
```

---

## 4. PostgreSQL 元数据表（DDL 草案）

实现位置：`apps/api/src/modules/bi/bi-schema.ts`，仿照现有 store 的 `OnModuleInit` 自动建表模式，不用单独迁移脚本。

```sql
CREATE TABLE IF NOT EXISTS bi_datasource (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  config_enc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_dataset (
  id TEXT PRIMARY KEY,
  datasource_id TEXT NOT NULL REFERENCES bi_datasource(id),
  name TEXT NOT NULL,
  source_ref TEXT NOT NULL,
  sql_template TEXT,
  yaml TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_field (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  data_type TEXT NOT NULL,
  agg TEXT,
  expr TEXT,
  format TEXT,
  sensitive BOOLEAN NOT NULL DEFAULT false,
  field_group TEXT,
  config JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS bi_relation (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  from_field TEXT NOT NULL,
  to_dataset TEXT NOT NULL,
  to_field TEXT NOT NULL,
  relation_type TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bi_query (
  id TEXT PRIMARY KEY,
  name TEXT,
  owner TEXT NOT NULL,
  ast JSONB NOT NULL,
  share_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_query_history (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  query_id TEXT,
  ast JSONB NOT NULL,
  elapsed_ms INTEGER NOT NULL,
  row_count INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_snippet (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  folder TEXT NOT NULL DEFAULT '/',
  owner TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bi_chart (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  query_id TEXT NOT NULL REFERENCES bi_query(id),
  config JSONB NOT NULL,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_dashboard (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  config JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  published BOOLEAN NOT NULL DEFAULT false,
  owner TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_dashboard_version (
  id BIGSERIAL PRIMARY KEY,
  dashboard_id TEXT NOT NULL REFERENCES bi_dashboard(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  config JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_alert_rule (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  query_id TEXT NOT NULL REFERENCES bi_query(id),
  condition JSONB NOT NULL,
  channels JSONB NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bi_alert_event (
  id BIGSERIAL PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES bi_alert_rule(id) ON DELETE CASCADE,
  fired_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  value JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'fired'
);

CREATE TABLE IF NOT EXISTS bi_report (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  dashboard_id TEXT REFERENCES bi_dashboard(id),
  query_id TEXT REFERENCES bi_query(id),
  cron TEXT,
  recipients JSONB NOT NULL,
  format TEXT NOT NULL DEFAULT 'pdf',
  enabled BOOLEAN NOT NULL DEFAULT true,
  owner TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bi_subscription (
  id TEXT PRIMARY KEY,
  object_type TEXT NOT NULL,
  object_id TEXT NOT NULL,
  username TEXT NOT NULL,
  channel TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_job (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  run_at TIMESTAMPTZ NOT NULL,
  locked_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS bi_permission (
  id TEXT PRIMARY KEY,
  subject_type TEXT NOT NULL,   -- user | role | group
  subject_id TEXT NOT NULL,
  object_type TEXT NOT NULL,    -- datasource | dataset | query | chart | dashboard | collection
  object_id TEXT NOT NULL,
  action TEXT NOT NULL          -- view | edit | admin
);

CREATE TABLE IF NOT EXISTS bi_rls_rule (
  id TEXT PRIMARY KEY,
  dataset_id TEXT NOT NULL REFERENCES bi_dataset(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  op TEXT NOT NULL,
  value_expr TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS bi_audit (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  action TEXT NOT NULL,
  object_type TEXT NOT NULL,
  object_id TEXT,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_cache (
  query_hash TEXT PRIMARY KEY,
  result_ref TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bi_lineage (
  id BIGSERIAL PRIMARY KEY,
  from_type TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_type TEXT NOT NULL,
  to_id TEXT NOT NULL
);
```

> 说明：结果集本体先落 `apps/api/runtime/bi-results/` 文件（jsonl/parquet 先 jsonl），`bi_cache.result_ref` 存路径。不要现在引入对象存储。

---

## 5. 后端模块职责拆解

| 子模块 | 职责 | 关键文件 |
|---|---|---|
| datasource | 数据源 CRUD、连接测试、schema 扫描 | `datasource/bi-datasource.service.ts`、`datasource/adapters/pg.adapter.ts` |
| dataset | 数据集/字段/关系/语义层 YAML | `dataset/bi-dataset.service.ts`、`dataset/semantic-yaml.ts` |
| query | 查询 AST 执行、SQL 编辑器、导出、历史、片段 | `query/bi-query.service.ts`、`bi-query-compiler.ts` |
| chart | 图表 CRUD、图表 registry 元数据 | `chart/bi-chart.service.ts` |
| dashboard | 仪表盘 CRUD、版本、导入导出 | `dashboard/bi-dashboard.service.ts` |
| alert | 告警规则、事件、通知 | `alert/bi-alert.service.ts` |
| scheduler | PG 任务队列、报表调度、缓存刷新 | `scheduler/bi-scheduler.service.ts` |
| perm | BI 对象权限、集合权限 | `perm/bi-perm.service.ts` |
| governance | 审计、血缘、指标目录、内容验证 | `governance/bi-audit.service.ts`、`bi-lineage.service.ts` |
| embed | 签名嵌入、guest token、白标配置 | `embed/bi-embed.service.ts` |
| ai | NL2SQL、图表生成、洞察、MCP | `ai/bi-ai.service.ts`、`ai/bi-mcp.server.ts` |
| api | OpenAPI、API key、CLI 支撑接口 | `api/bi-api.controller.ts` |

### 5.1 初始 API 清单（按此实现）

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/bi/datasources` | `bi:admin` | 新建数据源 |
| GET | `/api/bi/datasources` | `bi:view` | 列表 |
| POST | `/api/bi/datasources/:id/test` | `bi:admin` | 连接测试 |
| GET | `/api/bi/datasources/:id/schema` | `bi:view` | schema/字段扫描 |
| POST | `/api/bi/datasets` | `bi:edit` | 新建数据集 |
| GET | `/api/bi/datasets` | `bi:view` | 列表 |
| PUT | `/api/bi/datasets/:id` | `bi:edit` | 更新字段/指标/关系 |
| POST | `/api/bi/dataset/yaml/import` | `bi:edit` | YAML 导入 |
| GET | `/api/bi/dataset/yaml/export/:id` | `bi:view` | YAML 导出 |
| POST | `/api/bi/query/run` | `bi:view` | 执行 BiQuery AST |
| POST | `/api/bi/query/sql` | `bi:admin` | 原生 SQL（只读账号） |
| POST | `/api/bi/query/export` | `bi:view` | CSV / XLSX 导出 |
| GET | `/api/bi/query/history` | `bi:view` | 查询历史 |
| CRUD | `/api/bi/snippets` | `bi:edit` | SQL 片段 |
| CRUD | `/api/bi/charts` | `bi:edit` | 图表 |
| CRUD | `/api/bi/dashboards` | `bi:edit` | 仪表盘 |
| POST | `/api/bi/dashboards/:id/version` | `bi:edit` | 保存版本 |
| POST | `/api/bi/dashboards/:id/publish` | `bi:edit` | 发布 |
| CRUD | `/api/bi/alerts/rules` | `bi:edit` | 告警规则 |
| GET | `/api/bi/alerts/events` | `bi:view` | 告警事件 |
| CRUD | `/api/bi/reports` | `bi:edit` | 定时报表 |
| POST | `/api/bi/embed/sign` | `bi:admin` | 生成签名嵌入 token |
| POST | `/api/bi/ai/ask` | `bi:view` | 自然语言提问 |
| GET | `/api/bi/meta/permissions` | `bi:view` | 当前用户可用对象与动作 |

所有接口都必须经过 `AccessGuard` + `@RequirePerm`，并在 `bi-audit.ts` 留痕。

---

## 6. 前端模块职责拆解

| 模块 | 页面/组件 | 说明 |
|---|---|---|
| datasource | 数据源列表、新建/编辑、schema 浏览 | 连接测试必须能看到字段列表 |
| dataset | 数据集编辑器、字段配置、指标配置、关系配置、YAML 导入导出 | 复用 `field-map.ts` 的中文标签 |
| query | QueryBuilder、结果表格、SQL 编辑器、历史、片段 | QueryBuilder 产出 BiQuery AST |
| chart | 图表编辑器、图表库、预览 | ChartRenderer 统一按 config 渲染 |
| dashboard | 拖拽画布、筛选器配置、联动配置、版本历史 | 先网格，后自由画布 |
| alert | 告警规则、事件列表、通知渠道 | 复用现有 `modules/notify` / `bots` |
| governance | 权限、审计、血缘、指标目录、验证标记 | 仅 `bi:admin` 可见 |
| embed | 嵌入管理、签名链接生成 | 生成 iframe 代码 |
| ai | AI 问答、生成图表/看板 | 调用 `/api/bi/ai/ask` |
| dataapp | 表单/录入/动作配置 | 最后做 |

公共组件放 `apps/bi/src/components/`，不允许在 feature 之间互相 import；需要共享的代码放 `apps/bi/src/shared/` 或 `packages/shared/src/bi/`。

---

## 7. 分阶段执行清单

### Phase 0：契约与骨架（2 周）

开工前确认：

- 用户已同意新增依赖清单（见第 9 节）
- 权限点 `bi:view` / `bi:edit` / `bi:admin` 已加入 `permissions.ts`
- 前端路由前缀 `/bi`、API 前缀 `/api/bi` 已确认

要改/新建：

- `packages/shared/src/bi/{query,chart,dashboard,dataset,index}.ts`
- `apps/api/src/modules/auth/permissions.ts` 增加 3 个权限点
- `apps/api/src/modules/bi/bi.module.ts` 空壳并注册到 `app.module.ts`
- `apps/bi/package.json` / `vite.config.js` / `index.html` / `src/main.js` / `src/router/index.js` 空壳
- 本文第 3、4、5、6 节作为契约基线

步骤：

1. 写 4 个契约文件，导出全部类型。
2. 在 `permissions.ts` 增加权限点，确认内置 admin 仍 via `all: true` 具备。
3. 建 `BiModule`，先只注册空 controller，返回 200。
4. 建 `apps/bi` 空应用，只显示「BI 骨架」。
5. 根 `pnpm-workspace.yaml` 已含 `apps/*`，无需改。
6. 本地 `pnpm install` 仅在依赖获同意后执行。

验收：

- `pnpm --filter aeolus-workbench-backend build` 通过
- `pnpm --filter aeolus-bi build` 通过（依赖获同意后）
- `pnpm check:arch` 通过
- `bash scripts/manage.sh restart backend && bash scripts/manage.sh status` 全绿

---

### Phase 1：数据源与语义层（5–6 周）

覆盖：A1–A8、B1–B9

要改/新建：

- `apps/api/src/modules/bi/bi-schema.ts`
- `apps/api/src/modules/bi/datasource/*`
- `apps/api/src/modules/bi/dataset/*`
- `apps/bi/src/features/datasource/*`
- `apps/bi/src/features/dataset/*`

步骤：

1. `bi-schema.ts` 建第 4 节全部表，`OnModuleInit` 自动执行。
2. 定义 `BiDatasourceAdapter` 接口：`test()` / `listSchemas()` / `listFields()` / `sample()` / `run()`。
3. 实现 `PgAdapter`：用现有 `PgService`，连接串从 `.env` 读取，不在前端暴露。
4. 数据源 CRUD + 连接测试 + schema 扫描接口。
5. 数据集 CRUD + 字段/指标/关系配置。
6. 语义层 YAML 导入导出，字段标签优先取 `field-map.ts`。
7. 前端数据源列表/新建页、数据集编辑页。

验收：

- 能扫描现有 `delivery` / `violation` 表字段
- 能定义一个「配送超时率」指标并保存为 YAML
- 所有接口有审计记录

---

### Phase 2：查询引擎与安全边界（7–8 周）

覆盖：C1–C8、G1–G4

要改/新建：

- `apps/api/src/modules/bi/bi-query-compiler.ts`
- `apps/api/src/modules/bi/bi-rls.ts`
- `apps/api/src/modules/bi/query/*`
- `apps/bi/src/features/query/*`
- `apps/bi/src/components/QueryBuilder.vue`、`CodeEditor.vue`、`DataTable.vue`

步骤：

1. 实现 `compileQuery(ast, dataset, scope, user)`：只白名单字段，参数化 SQL，注入 RLS。
2. `/api/bi/query/run` 执行 AST，`limit` 硬封顶 10000。
3. 结果落 `runtime/bi-results/`，返回列定义 + 行 + total + truncated。
4. `/api/bi/query/sql`：必须从 `.env` 读只读账号，设 `statement_timeout`，全量审计。
5. 查询历史、保存查询、分享 token、SQL 片段 CRUD。
6. CSV / XLSX 导出。
7. 表计算（窗口/透视/聚合）先在 Python `domains/bi/table_calc.py` 实现，后端调用。

验收：

- 越权用户查敏感数据集返回 0 行或 403
- SQL 编辑器执行 `DELETE` 被拒绝并审计
- 10 万行结果分页不超时

---

### Phase 3：可视化与图表体系（6–7 周）

覆盖：D1–D10

要改/新建：

- `apps/bi/src/components/ChartRenderer.vue`
- `apps/bi/src/features/chart/*`
- `packages/shared/src/bi/chart.ts` 补齐 registry 元数据

步骤：

1. 用 ECharts 建图表注册表：`type → 渲染函数 + 默认 config`。
2. 实现 D1–D7 基础图表，再补 D8–D10。
3. 图表配置表单：轴字段、系列、颜色、格式、tooltip、阈值。
4. 组合图/双轴/多系列。
5. 透视表独立实现（表格 + 行/列维度 + 聚合）。
6. 图表导出 PNG、嵌入链接。

验收：

- 同一份查询结果可切换至少 15 种图表类型
- 图表配置 JSON 可保存、回显、分享

---

### Phase 4：仪表盘与交互（6–7 周）

覆盖：E1–E11

要改/新建：

- `apps/bi/src/components/DashboardGrid.vue`
- `apps/bi/src/features/dashboard/*`

步骤：

1. 网格布局：先固定栅格（列宽 + 行高），支持拖拽和 resize。
2. 仪表盘 items 引用 chart/query/text/action。
3. 全局筛选器：字段 + 控件类型 + 应用到哪些 items。
4. 跨图表联动：点击图表值 → 更新筛选上下文 → 重新查询相关图表。
5. URL 参数驱动筛选。
6. 下钻：图表点击 → 跳明细查询页。
7. 注释、版本、JSON 导入导出、模板。

验收：

- 不写代码拖出 3 图表 + 2 筛选器的看板
- 看板 JSON 导出后再导入完全还原

---

### Phase 5：调度、告警与订阅（5 周）

覆盖：F1–F7

要改/新建：

- `apps/api/src/main-bi-worker.ts`
- `apps/api/src/modules/bi/scheduler/*`
- `apps/api/src/modules/bi/alert/*`
- `deploy/aeolus-bi-worker.service`
- `scripts/manage.sh` 增加 bi-worker

步骤：

1. `bi_job` 作为 PG 队列，worker 每 5 秒抢占。
2. 告警规则编译成查询 + 条件判断，命中写 `bi_alert_event`。
3. 通知渠道先钉钉 + Email + Webhook，复用现有 `modules/notify` / `bots`。
4. 定时报表：cron 解析 + 报表渲染 + 发送。
5. 静默/抑制/分组/状态管理。
6. `manage.sh` 加 `bi-worker` 启停和健康检查。

验收：

- 配一条阈值告警能推送到钉钉
- 日报每天定时发出
- `bash scripts/manage.sh status` 显示 bi-worker 健康

---

### Phase 6：权限、SSO 与治理（5–6 周，可并行）

覆盖：G5–G11、H1–H8

要改/新建：

- `apps/api/src/modules/bi/perm/*`
- `apps/api/src/modules/bi/governance/*`
- `apps/bi/src/features/governance/*`

步骤：

1. `bi_permission` 对象级权限：按用户/角色/组授权 datasource/dataset/query/chart/dashboard。
2. `bi_rls_rule` 行级规则，查询编译阶段强制注入。
3. 列级安全：`bi_field.sensitive` + 权限过滤。
4. 复用 Aeolus 现有 SSO（OIDC/SAML/LDAP/Google）、2FA、API Key；BI 不另造账号。
5. 审计日志、使用分析、数据血缘、指标目录、内容验证标记。
6. 版本控制/Review/PR/回滚/评论：先做 JSON 版本 + 审核状态，不做 Git PR 集成。

验收：

- viewer 看不到 `bi:edit` 菜单和操作
- 所有 BI 操作在 `bi_audit` 有记录
- 敏感字段对无权限用户不可见

---

### Phase 7：嵌入、API 与数据应用（6–8 周）

覆盖：I1–I8、L1–L4

要改/新建：

- `apps/api/src/modules/bi/embed/*`
- `apps/api/src/modules/bi/api/*`
- `apps/bi/src/features/embed/*`
- `apps/bi/src/features/dataapp/*`

步骤：

1. 签名嵌入：服务端生成带过期时间的 token，前端 iframe 校验。
2. Guest 访问、白标、主题、自定义域名配置。
3. REST API + OpenAPI 文档；API Key 走现有鉴权体系。
4. CLI：基于 REST API 的 dataset/dashboard 导入导出。
5. MCP Server：暴露 dataset/query/chart/dashboard/metric 工具。
6. 数据应用：可编辑表格、表单、模型动作、自定义动作、回写数据库（必须写审计）。

验收：

- 第三方页面可用签名 URL 嵌入单个图表
- 有权限用户能在 Data App 录入并回写，且审计完整

---

### Phase 8：AI 能力（6–8 周）

覆盖：K1–K7

要改/新建：

- `apps/api/src/modules/bi/ai/*`
- `apps/bi/src/features/ai/*`

步骤：

1. `/api/bi/ai/ask`：自然语言 → 语义层上下文 → 生成 BiQuery AST → 走统一编译引擎。
2. 禁止模型直连数据库；生成的 AST 必须过权限校验。
3. AI 生成图表配置、仪表盘配置。
4. 数据摘要、洞察解读、深度研究。
5. AI Agent 权限约束、Agent 身份、使用审计、开关控制。
6. MCP 工具接入 Claude / ChatGPT。

验收：

- 自然语言提问生成的 SQL/图表仍受 RLS 约束
- AI 调用有完整审计与开关

---

### Phase 9：运维加固与性能（持续）

覆盖：J1–J7

步骤：

1. 查询缓存：`query_hash → result_ref`，命中直接返回。
2. 预聚合：常用维度组合在 Python 侧定时计算。
3. 索引：按 BI 查询模式给业务表加索引，先 EXPLAIN 再决定。
4. Worker 高可用、任务重试、幂等。
5. 监控/日志/健康检查/备份恢复。
6. 多环境 dev/prod、序列化迁移。
7. 多语言、时区、主题、压测。

验收：核心看板秒级响应；系统可观测、可恢复、可迁移。

---

## 8. 功能编号到模块映射

| 编号 | 能力域 | 主要落点 |
|---|---|---|
| A1–A8 | 数据接入 | `modules/bi/datasource`、`apps/bi/src/features/datasource` |
| B1–B9 | 语义层 | `modules/bi/dataset`、`packages/shared/src/bi/dataset.ts` |
| C1–C10 | 查询探索 | `modules/bi/query`、`bi-query-compiler.ts`、`features/query` |
| D1–D10 | 可视化 | `features/chart`、`ChartRenderer.vue` |
| E1–E11 | 仪表盘 | `features/dashboard`、`DashboardGrid.vue` |
| F1–F7 | 告警订阅 | `modules/bi/alert`、`scheduler`、`main-bi-worker.ts` |
| G1–G11 | 权限安全 | 现有 auth/guard + `modules/bi/perm` + `bi-rls.ts` |
| H1–H8 | 协作治理 | `modules/bi/governance` |
| I1–I8 | 嵌入集成 | `modules/bi/embed`、`modules/bi/api` |
| J1–J7 | 运维 | `main-bi-worker.ts`、`scripts/manage.sh`、Actions、监控 |
| K1–K7 | AI | `modules/bi/ai` |
| L1–L4 | 数据应用 | `apps/bi/src/features/dataapp` |

---

## 9. 依赖清单（必须用户同意后才能装）

### 9.1 前端 `apps/bi/package.json`

- `vue` ^3.x（workspace 已有）
- `vue-router` ^4.x（workspace 已有）
- `pinia` ^2.x（workspace 已有）
- `echarts` ^5.x 或 ^6.x（**新增，待确认**）
- `codemirror` / `@codemirror/*` ^6.x（**新增，待确认**）
- `vue-grid-layout` 或同类拖拽网格（**新增，待确认**）
- `xlsx`（**新增，待确认**）
- `zod` ^3.x（**新增，待确认**）
- `@aeolus/shared` / `@shared`（复用，不新增）

### 9.2 后端 `apps/api/package.json`

- `zod` 或 `ajv`（**新增，待确认**，用于校验 AST）
- 可选 `node-sql-parser`（**新增，待确认**，SQL 编辑器静态分析）
- `pg` 已有
- `xlsx` 若后端导出则在 api 侧也需新增（**待确认**）

### 9.3 不引入

- Redis / ClickHouse / 额外数据库 / 对象存储：本次不引入
- 任何系统级包：未经明确同意不安装

---

## 10. 验证命令手册

```bash
# 本地构建
pnpm --filter aeolus-workbench-backend build
pnpm --filter aeolus-bi build                 # apps/bi 建好后
pnpm --filter aeolus-workbench-web build      # 若改了 apps/web 的菜单入口

# 架构检查
pnpm check:arch

# 本地服务
bash scripts/manage.sh restart backend
bash scripts/manage.sh restart worker
bash scripts/manage.sh restart bi-worker     # Phase 5 后
bash scripts/manage.sh status

# 接口冒烟（本地默认管理员仅开发环境使用）
curl -s -X POST -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin123"}' \
  http://127.0.0.1:8787/api/auth/signin

curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/api/bi/datasets
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8787/health
```

> 测试 token 不要打印到日志或文档；用 shell 变量传递，输出前 redact。

---

## 11. 安全 Guardrails（每次写代码前自检）

1. 新接口是否 `@RequirePerm`？
2. 查询是否走 `compileQuery`？有没有漏掉 RLS/x-scope？
3. 前端有没有传原始 SQL？有则必须改走 `/api/bi/query/sql` 且只读账号。
4. `limit` 是否封顶？`offset` 是否校验？
5. 敏感字段是否按 `bi_field.sensitive` 过滤？
6. 操作是否写 `bi_audit`？
7. feature 之间有没有非法 import？跑 `pnpm check:arch`。
8. 有没有安装依赖/系统软件？没有用户同意就停。
9. 有没有碰服务器？没有明确指令就不碰。
10. 有没有主动 commit/push/改 git 配置？没有明确指令就不做。

---

## 12. 下次开工第一刀（从这里开始）

按以下顺序执行，不要跳：

1. 读本文；`git status --short`。
2. 向用户确认第 9 节依赖清单；未确认则只做不依赖新包的 Phase 0 骨架。
3. 创建 `packages/shared/src/bi/` 四个契约文件 + `index.ts`。
4. 在 `permissions.ts` 增加 `bi:view` / `bi:edit` / `bi:admin`。
5. 创建 `apps/api/src/modules/bi/bi.module.ts`，注册到 `app.module.ts`。
6. 创建 `apps/bi` 空应用骨架（若依赖未确认，只建目录与最简 Vite 配置，不安装）。
7. 写 `bi-schema.ts` 建第 4 节全部表。
8. 实现 `PgAdapter` + 数据源 CRUD + schema 扫描。
9. 实现 `compileQuery` + `/api/bi/query/run`。
10. 用 `delivery` 表做纵向切片：定义一个数据集 → 发一条 BiQuery → 返回表格。
11. 构建 + 重启 + 冒烟：`pnpm --filter aeolus-workbench-backend build`、`bash scripts/manage.sh restart backend`、`curl /api/bi/datasets`。
12. 向用户汇报本地验证结果；是否提交/推送由用户决定。

第一刀完成的定义：

- `packages/shared/src/bi/` 有可编译的类型
- `bi_*` 表自动建出
- 能扫描 `delivery` 表字段
- 能执行一条 AST 查询并返回 JSON
- 本地构建和服务状态全绿

之后的每一个 Phase 都按本文第 7 节逐步叠加。
