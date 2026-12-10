import type { BiChartConfig } from './chart.js';
import type { BiDashboardConfig } from './dashboard.js';
import type { BiQuery } from './query.js';

/** Phase 8 AI 能力共享契约：Agent 身份、生成结果、洞察与 MCP 工具。 */

export type BiAiAction = 'ask' | 'chart' | 'dashboard' | 'insights' | 'research' | 'mcp';

export const BI_AI_ACTIONS: BiAiAction[] = ['ask', 'chart', 'dashboard', 'insights', 'research', 'mcp'];

export interface BiAiAgent {
  id: string;
  name: string;
  description: string;
  actions: BiAiAction[];
  datasetIds: string[];
  enabled: boolean;
  owner: string;
  createdAt: string;
}

export interface BiAiSettings {
  enabled: boolean;
  maxRows: number;
  provider: string;
}

export interface BiAiAskRequest {
  question: string;
  datasetId?: string;
  agentId?: string;
  execute?: boolean;
}

export interface BiAiAskResponse {
  question: string;
  datasetId: string;
  ast: BiQuery | null;
  confidence: number;
  explanation: string[];
  suggestions: string[];
  needsBuilder: boolean;
  agentId: string;
  result?: {
    columns: unknown[];
    rows: Record<string, unknown>[];
    total: number;
    truncated: boolean;
    elapsedMs: number;
  };
}

export interface BiAiChartRequest {
  question?: string;
  datasetId?: string;
  queryId?: string;
  agentId?: string;
}

export interface BiAiChartSuggestion {
  name: string;
  config: BiChartConfig;
  reason: string;
  datasetId: string;
  queryId?: string;
}

export interface BiAiDashboardRequest {
  name?: string;
  question?: string;
  datasetId?: string;
  chartIds?: string[];
  queryIds?: string[];
  agentId?: string;
}

export interface BiAiDashboardSuggestion {
  name: string;
  config: BiDashboardConfig;
  reason: string;
}

export type BiAiInsightKind = 'summary' | 'trend' | 'distribution' | 'outlier' | 'suggestion';

export interface BiAiInsight {
  kind: BiAiInsightKind;
  title: string;
  detail: string;
  severity?: 'info' | 'warn';
}

export interface BiAiInsightResponse {
  datasetId: string;
  ast: BiQuery | null;
  insights: BiAiInsight[];
  rowCount: number;
  agentId: string;
}

export interface BiAiResearchRequest {
  question?: string;
  datasetId?: string;
  queryId?: string;
  agentId?: string;
}

export interface BiAiMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface BiAiMcpCallRequest {
  name: string;
  arguments?: Record<string, unknown>;
}

export const BI_AI_MCP_TOOLS: BiAiMcpTool[] = [
  {
    name: 'bi_describe_dataset',
    description: '列出可见数据集及其字段元数据，用于构造语义层查询',
    inputSchema: { type: 'object', properties: { datasetId: { type: 'string' } } },
  },
  {
    name: 'bi_ai_ask',
    description: '自然语言提问，返回语义层 AST 与权限内查询结果',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string' },
        datasetId: { type: 'string' },
        agentId: { type: 'string' },
      },
      required: ['question'],
    },
  },
  {
    name: 'bi_run_query',
    description: '执行 BiQuery AST；仍受调用者数据权限与 RLS 约束',
    inputSchema: { type: 'object', properties: { ast: { type: 'object' }, queryId: { type: 'string' } } },
  },
  {
    name: 'bi_suggest_chart',
    description: '按问题与结果字段生成图表配置',
    inputSchema: { type: 'object', properties: { question: { type: 'string' }, queryId: { type: 'string' }, datasetId: { type: 'string' } } },
  },
  {
    name: 'bi_suggest_dashboard',
    description: '按给定图表/查询 ID 生成仪表盘配置',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, chartIds: { type: 'array' }, queryIds: { type: 'array' } } },
  },
  {
    name: 'bi_insights',
    description: '对查询结果做确定性摘要、趋势、分布与异常解读',
    inputSchema: { type: 'object', properties: { question: { type: 'string' }, queryId: { type: 'string' }, datasetId: { type: 'string' } } },
  },
];
