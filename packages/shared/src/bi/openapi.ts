import type { BiQuery } from './query.js';

/** Phase 7 开放 API / 插件 / NL 的共享契约。 */

export type BiApiKeyScope = 'view' | 'edit' | 'admin';

export interface BiApiKey {
  id: string;
  name: string;
  prefix: string;
  scopes: BiApiKeyScope[];
  owner: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  useCount: number;
  revoked: boolean;
  createdAt: string;
}

export interface BiWebhook {
  id: string;
  event: string;
  url: string;
  secret: string | null;
  enabled: boolean;
  owner: string;
  createdAt: string;
}

export type BiPluginKind = 'chart' | 'datasource' | 'renderer';

export interface BiPluginChartType {
  type: string;
  label: string;
  group?: string;
  /** 声明式 ECharts option 模板，禁止 JS 代码；占位符见 docs/bi/api-reference.md。 */
  builder: Record<string, unknown>;
}

export interface BiPluginManifest {
  chartTypes?: BiPluginChartType[];
  dataSources?: { type: string; label: string }[];
  renderers?: { type: string; label: string }[];
}

export interface BiPlugin {
  id: string;
  name: string;
  version: string;
  kind: BiPluginKind;
  manifest: BiPluginManifest;
  enabled: boolean;
  owner: string;
  createdAt: string;
}

export interface BiNlParseRequest {
  question: string;
  datasetId?: string;
}

export interface BiNlParseResponse {
  question: string;
  datasetId: string;
  ast: BiQuery | null;
  confidence: number;
  explanation: string[];
  suggestions: string[];
  needsBuilder: boolean;
}

export const BI_WEBHOOK_EVENTS = ['dataset.updated', 'alert.fired', 'dashboard.published'] as const;
