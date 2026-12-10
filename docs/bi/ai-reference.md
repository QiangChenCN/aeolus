# Aeolus BI AI 能力参考（Phase 8）

工作台入口：`BI 工作台 → AI`（`/bi/ai`）。实现落在 `apps/api/src/modules/bi/ai/`，
共享契约在 `packages/shared/src/bi/ai.ts`。

## 1. 边界与权限

- AI **不直连业务数据库**，也不执行模型生成的 SQL。自然语言先解析成语义层 `BiQuery` AST，
  再交给 `BiQueryService.run()` 统一编译执行。
- `run()` 会施加数据集对象权限、角色数据范围（scope）与 RLS；AI 只把 `ctx.actor` 改为
  `ai:<agentId>:<调用者>` 用于审计，不改变 `user/role/scope`。
- Agent 只能**收窄**能力：动作白名单 + 数据集白名单；不存在 Agent 提权。
- 所有 AI 调用写 `bi_audit`，动作前缀 `ai.*`；读接口经 `BiAuditReadInterceptor`。

## 2. 开关与设置

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/bi/ai` | `bi:view` | AI 模块状态 |
| GET | `/api/bi/ai/settings` | `bi:view` | 当前设置 |
| POST | `/api/bi/ai/settings` | `bi:admin` | 修改 `enabled/maxRows/provider` |

停用后所有 AI 接口返回明确错误。默认 `provider=rule-based`，无需外部模型或 API Key；
后续可替换为模型 Provider，AST 权限校验链路不变。

## 3. 能力接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/bi/ai/ask` | 自然语言 → AST → 权限内查询结果 |
| POST | `/api/bi/ai/chart` | 按问题与字段生成图表配置 |
| POST | `/api/bi/ai/dashboard` | 按图表/查询引用生成看板配置 |
| POST | `/api/bi/ai/insights` | 摘要、趋势、分布、异常解读 |
| POST | `/api/bi/ai/research` | 多维度对比的确定性深度研究 |

示例：

```jsonc
// POST /api/bi/ai/ask
{ "question": "上周各团队超时最多的前 10 名", "datasetId": "<id>", "execute": true }
```

响应含 `ast`、`confidence`、`explanation[]`、`suggestions[]`、`needsBuilder`、`agentId`，
执行后额外返回 `result`。低置信度时 `needsBuilder=true`，建议在查询构建器中补全后再执行。

## 4. Agent 管理

| 方法 | 路径 | 权限 |
|---|---|---|
| GET | `/api/bi/ai/agents` | `bi:view` |
| POST | `/api/bi/ai/agents` | `bi:admin` |
| PUT | `/api/bi/ai/agents/:id` | `bi:admin` |
| POST | `/api/bi/ai/agents/:id/toggle` | `bi:admin` |
| DELETE | `/api/bi/ai/agents/:id` | `bi:admin` |

Agent 字段：`id/name/description/actions/datasetIds/enabled/owner/createdAt`。
可选动作：`ask`、`chart`、`dashboard`、`insights`、`research`、`mcp`。
内置 `bi-assistant` 始终可用且不可覆盖；`datasetIds` 为空表示不限数据集。

## 5. MCP 工具

会话侧：`GET /api/bi/ai/mcp/tools`、`POST /api/bi/ai/mcp/call`；
开放 API 侧（API Key）：`GET /api/v1/bi/ai/mcp/tools`、`POST /api/v1/bi/ai/mcp/call`。

```jsonc
// POST /api/v1/bi/ai/mcp/call
{
  "name": "bi_ai_ask",
  "arguments": { "question": "近 7 天超时最多的前 5 名", "datasetId": "<id>" }
}
```

可用工具：`bi_describe_dataset`、`bi_ai_ask`、`bi_run_query`、`bi_suggest_chart`、
`bi_suggest_dashboard`、`bi_insights`。每个工具的 `inputSchema` 由 `/mcp/tools` 返回，
Claude / ChatGPT 的自定义 HTTP 工具可直接按该清单注册。

## 6. 审计动作

`ai.ask`、`ai.chart_suggest`、`ai.dashboard_suggest`、`ai.insights`、`ai.research`、
`ai.mcp_call`、`ai.settings.update`、`ai.agent.create/update/delete/enable/disable`。
所有记录均带 `objectType=ai-agent|ai-setting` 与关键参数摘要，可在「治理 → 审计日志」检索。
