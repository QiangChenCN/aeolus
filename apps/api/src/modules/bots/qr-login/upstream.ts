/**
 * 扫码登录上游调用的共享工具。
 *
 * 五个上游（飞书 / 钉钉 / 企微 / QQ / Zalo / 微信）各有自己的鉴权头与编码方式，
 * 这里统一「发请求 → 读 JSON → 把异常转成可读错误」，让各 provider 只写协议本身。
 */

/** 上游响应：保留 HTTP 状态码，个别平台用状态码表达业务状态（如 Zalo 的 202/498）。 */
export interface UpstreamResponse {
  status: number;
  ok: boolean;
  /** 原始文本，便于在错误信息里回显上游原因。 */
  text: string;
  /** 解析成功后的 JSON（上游返回非 JSON 时为 undefined）。 */
  json?: Record<string, unknown>;
}

export interface UpstreamOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  /** 以 JSON 提交。 */
  json?: unknown;
  /** 以 application/x-www-form-urlencoded 提交。 */
  form?: Record<string, string>;
  timeoutMs?: number;
  /**
   * 上游用 4xx 承载业务状态时置 true（如飞书 poll 的 authorization_pending 返回 HTTP 400）：
   * 只要响应体是 JSON 就照常返回，由调用方按 error 字段分支；非 JSON 仍按错误处理。
   */
  allowHttpErrorJson?: boolean;
  /** 失败原因前缀，例如「获取二维码」。 */
  what: string;
}

const DEFAULT_TIMEOUT_MS = 12_000;

/** 发一次上游请求；网络异常/超时转成可读错误，HTTP 状态与 JSON 交给调用方判断。 */
export async function fetchUpstream(url: string, opts: UpstreamOptions): Promise<UpstreamResponse> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers || {}) };
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form !== undefined) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(opts.form).toString();
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
  } catch (e) {
    throw new Error(`${opts.what}失败：${(e as Error).message}`);
  }
  const text = await res.text().catch(() => '');
  let json: Record<string, unknown> | undefined;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object') json = parsed as Record<string, unknown>;
  } catch {
    /* 上游返回非 JSON：交由调用方按状态码判断 */
  }
  return { status: res.status, ok: res.ok, text, json };
}

/**
 * 取上游 JSON：非 2xx 或非 JSON 都转成可读错误。
 * 需要按业务状态码分支的平台请直接用 fetchUpstream。
 */
export async function fetchUpstreamJson(url: string, opts: UpstreamOptions): Promise<Record<string, unknown>> {
  const res = await fetchUpstream(url, opts);
  if (!res.json) {
    throw new Error(`${opts.what}失败：HTTP ${res.status} ${res.text.slice(0, 120)}`);
  }
  if (!res.ok && !opts.allowHttpErrorJson) {
    throw new Error(`${opts.what}失败：HTTP ${res.status} ${res.text.slice(0, 120)}`);
  }
  return res.json;
}

/** 从上游 JSON 里取字符串字段（缺失或非字符串时返回空串）。 */
export function str(data: Record<string, unknown> | undefined, key: string): string {
  const v = data?.[key];
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

/** 从上游 JSON 里取对象字段。 */
export function obj(data: Record<string, unknown> | undefined, key: string): Record<string, unknown> | undefined {
  const v = data?.[key];
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}
