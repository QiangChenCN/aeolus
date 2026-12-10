# Aeolus BI 开放平台参考（Phase 7）

面向外部系统对接 BI 的 API Key、REST v1、Webhook、声明式插件与自然语言解析。
工作台入口：`BI 工作台 → 开放平台`（`/bi/openapi`）。

## 1. 认证与限流

1. 在「开放平台 → API Key」签发，或使用管理接口 `POST /api/bi/api-keys`。
2. Token 形如 `bi_...`，**只在创建响应中返回一次**；服务端只保存 SHA-256 哈希与 12 位前缀。
3. 请求头任选其一：`X-API-Key: bi_...`、`X-BI-API-Key: bi_...`、`Authorization: Bearer bi_...`。
4. `scopes` 决定 RBAC 受限会话角色：`view→viewer`、`edit→operator`、`admin→admin`。开放 API 当前全部要求 `view`；数据权限与 RLS 仍按 Key owner 角色过滤。
5. 限流：每个 Key 120 次/分钟，超限返回 401；撤销后立即失效。
6. 有效期 1–90 天，默认 30 天。每次调用更新 `last_used_at` / `use_count`。

```bash
curl -H 'X-API-Key: bi_你的token' 'http://<host>/api/v1/bi/health'
```

## 2. REST v1 端点

统一前缀 `/api/v1/bi`，JSON 入参与响应。错误响应体含 `message`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 探测连通性，返回 `keyId`、`owner`、`scopes` |
| GET | `/datasets` | 当前身份可见的数据集及字段摘要 |
| POST | `/query` | 执行语义层查询，入参 `{ ast }` 或 `{ queryId }` |
| GET | `/dashboards` | 已发布看板列表 |
| GET | `/dashboards/:id/data` | 取看板第一个可执行组件的结果 |
| POST | `/nl` | 自然语言问题解析为 `BiQuery` AST |
| GET | `/plugins` | 已启用插件清单（声明式 manifest） |

### 2.1 查询

```jsonc
// POST /api/v1/bi/query
{
  "ast": {
    "datasetId": "ds_xxx",
    "dimensions": ["team"],
    "metrics": [{ "field": "cnt", "agg": "sum", "alias": "metric_value" }],
    "filters": [],
    "sort": [{ "field": "metric_value", "direction": "desc" }],
    "limit": 10,
    "offset": 0
  }
}
```

响应：

```json
{ "columns": [], "rows": [], "total": 0, "truncated": false, "elapsedMs": 0 }
```

每次查询都会写审计（`openapi.query`，记录 Key ID、datasetId、行数）。SQL 由语义层生成并施加字段白名单、RLS 与角色数据范围。

### 2.2 自然语言解析

```jsonc
// POST /api/v1/bi/nl
{ "question": "上周各团队超时最多的前 10 名", "datasetId": "ds_xxx" }
```

响应字段：`question`、`datasetId`、`ast`（`BiQuery | null`）、`confidence`（0–1）、
`explanation[]`、`suggestions[]`、`needsBuilder`。低置信度时 `ast` 可能为 `null`，应在查询构建器中补全。

## 3. Webhook

管理接口（会话权限 `bi:edit`）：`GET /api/bi/webhooks`、`POST /api/bi/webhooks`、
`POST /api/bi/webhooks/:id/toggle`、`DELETE /api/bi/webhooks/:id`。

事件：`dataset.updated`、`alert.fired`、`dashboard.published`。

投递格式：

```json
{ "event": "alert.fired", "timestamp": "2026-12-10T08:00:00.000Z", "data": { "..." : "..." } }
```

配置 `secret` 后带签名头：

```
X-BI-Signature: <hex(HMAC-SHA256(secret, 原始请求体))>
```

接收方应使用原始 body 字节计算并做常量时间比较；超时 5 秒。单个订阅失败只写审计
（`webhook.failed`），不回滚业务主流程。

## 4. 声明式插件

管理接口（会话权限 `bi:admin`）：`/api/bi/plugins` CRUD 与 `/api/bi/plugins/:id/toggle`。
插件只提供 JSON manifest，**不执行插件 JS**；类型名必须匹配
`^[a-zA-Z][a-zA-Z0-9_]*$`，不得与内置图表类型冲突，builder 序列化后不超过 20KB。

```json
{
  "name": "阶梯线插件",
  "version": "1.0.0",
  "kind": "chart",
  "manifest": {
    "chartTypes": [
      {
        "type": "step_line",
        "label": "阶梯线",
        "builder": {
          "xAxis": { "type": "category", "data": "$categories" },
          "yAxis": { "type": "value" },
          "series": [{ "type": "line", "step": "end", "data": "$values", "name": "$label" }]
        }
      }
    ]
  }
}
```

builder 占位符（仅做数据替换，无求值）：

| 占位符 | 含义 |
|---|---|
| `$categories` | X 字段的字符串数组 |
| `$values` | 首个 Y 字段的数值数组 |
| `$pairs` | `[{ name, value }]` 数组 |
| `$rows` | 原始结果行 |
| `$xField` / `$yField` / `$yFields` | 字段映射 |
| `$label` | Y 字段展示名 |
| `$max` | Y 字段最大值（至少为 1） |
| `$color` | 默认调色板数组 |

字符串中也可用 `{{ $token }}` 插值；对象键 `__proto__` / `constructor` / `prototype` 会被丢弃。
启用后前端图表工作台自动注册新类型；插件变更后页面会重新拉取注册信息。

## 5. TypeScript SDK

工作区内可直接：

```ts
import { BiClient } from '@aeolus/shared';

const bi = new BiClient({
  baseUrl: 'http://localhost:8787',
  apiKey: process.env.BI_API_KEY!,
});

const datasets = await bi.datasets();
const result = await bi.query({
  datasetId: datasets[0].id,
  dimensions: [],
  metrics: [],
});
```

SDK 仅依赖 `fetch`（Node 18+ / 浏览器），可通过 `options.fetch` 注入自定义实现。工作区外可参照
`packages/shared/src/bi/openapi-client.ts` 自行封装，接口契约见 `packages/shared/src/bi/openapi.ts`。

## 6. 前端管理页

`BI 工作台 → 开放平台` 提供 API Key 签发/撤销、Webhook 订阅、插件注册与实时重载、
NL 解析试验台，以及端点与验签示例。写操作按 `bi:edit` / `bi:admin` 收敛，与后端 `@RequirePerm` 一致。
