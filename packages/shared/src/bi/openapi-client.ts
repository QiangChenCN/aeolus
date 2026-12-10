import type { BiQuery } from './query.js';
import type { BiNlParseResponse, BiPlugin } from './openapi.js';

type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<any>;

export interface BiClientOptions {
  /** 例如 http://localhost:8787，末尾斜杠可省略。 */
  baseUrl: string;
  /** bi_ 开头的 API Key；也可用 X-BI-API-Key 之外的 Bearer 方式传给服务端。 */
  apiKey: string;
  /** 自定义 fetch（Node 18+ / 浏览器默认可用），便于注入代理或测试桩。 */
  fetch?: FetchLike;
}

export interface BiDatasetBrief {
  id: string;
  name: string;
  sourceRef: string;
  fields: { name: string; label: string; kind: string; dataType: string; agg: string }[];
}

export interface BiOpenQueryResult {
  columns: { name: string; label?: string; type?: string }[];
  rows: Record<string, unknown>[];
  total: number;
  truncated: boolean;
  elapsedMs: number;
}

/**
 * BI 开放 API v1 的极简客户端。仅依赖 fetch，工作区内外都可直接复制使用。
 * Key 只会通过请求头传递，不会写入 URL 或日志。
 */
export class BiClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;

  constructor(options: BiClientOptions) {
    if (!options?.baseUrl) throw new Error('baseUrl 不能为空');
    if (!options?.apiKey) throw new Error('apiKey 不能为空');
    const impl = options.fetch || (globalThis as any).fetch;
    if (typeof impl !== 'function') throw new Error('当前运行时没有 fetch，请通过 options.fetch 注入');
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = impl.bind(globalThis);
  }

  health(): Promise<{ ok: boolean; keyId: string; owner: string; scopes: string[] }> {
    return this.request('/api/v1/bi/health');
  }

  datasets(): Promise<BiDatasetBrief[]> {
    return this.request('/api/v1/bi/datasets');
  }

  /** 传语义层 AST 或已保存查询 ID。 */
  query(astOrQueryId: BiQuery | string): Promise<BiOpenQueryResult> {
    const body = typeof astOrQueryId === 'string'
      ? { queryId: astOrQueryId }
      : { ast: astOrQueryId };
    return this.request('/api/v1/bi/query', { method: 'POST', body: JSON.stringify(body) });
  }

  dashboards(): Promise<{ id: string; name: string; config: unknown; updatedAt: string }[]> {
    return this.request('/api/v1/bi/dashboards');
  }

  dashboardData(id: string): Promise<{ dashboardId: string; columns: unknown[]; rows: unknown[]; total: number }> {
    return this.request(`/api/v1/bi/dashboards/${encodeURIComponent(id)}/data`);
  }

  nl(question: string, datasetId?: string): Promise<BiNlParseResponse> {
    return this.request('/api/v1/bi/nl', {
      method: 'POST',
      body: JSON.stringify({ question, datasetId }),
    });
  }

  plugins(): Promise<BiPlugin[]> {
    return this.request('/api/v1/bi/plugins');
  }

  private async request<T>(path: string, init: Record<string, unknown> = {}): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-BI-API-Key': this.apiKey,
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const payload = await res.json();
        message = payload?.message || payload?.error || message;
      } catch { /* 非 JSON 响应保留状态码 */ }
      throw new Error(message);
    }
    return res.json() as Promise<T>;
  }
}
