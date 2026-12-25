import { Injectable, Logger, Optional } from '@nestjs/common';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotMonitoringStoreService } from './bot-monitoring-store.service.js';
import { describeNetError } from '../../common/net-error.js';
import {
  ConsoleModel, ConsoleProvider, LlmMessage, LlmRequester, LlmSettings,
} from './bot-console.types.js';

interface ResolvedModel {
  model: ConsoleModel;
  provider: ConsoleProvider;
  requester: LlmRequester;
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
}

interface BuiltRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/**
 * 真实模型调用：LangBot 的 Provider + Model + requester 三层口径。
 *
 * - Provider 决定协议、地址、密钥；Model 决定模型标识与生成参数；
 * - 零新增依赖，使用全局 fetch（OTel undici 插桩自动生效）+ AbortController 超时；
 * - 明文 apiKey 只从 BotConfigService.getConsole() 读取，绝不进入对外视图/日志；
 * - 超时显著短于网关的 60s 查询超时，失败不冒泡到 IM 长连接。
 */
@Injectable()
export class BotLlmService {
  private readonly logger = new Logger(BotLlmService.name);

  constructor(
    private readonly cfg: BotConfigService,
    private readonly diag: BotDiagnosticsService,
    /** 可选注入：PG 监控仓库，用于把模型调用落进 bot_llm_call。无 PG / 单测时不传。 */
    @Optional() private readonly monitorStore?: BotMonitoringStoreService,
  ) {}

  settings(): LlmSettings {
    return this.cfg.getConsole().llm;
  }

  /** 对外可展示的模型清单（不含密钥）。 */
  listModels(): Array<Record<string, unknown>> {
    const c = this.cfg.getConsole();
    return c.models.map((m) => {
      const p = c.providers.find((x) => x.name === m.provider);
      // 回全量模型参数（temperature/maxTokens/systemPrompt），编辑弹窗才能原样回填。
      return {
        ...m,
        provider: m.provider || '', modelId: m.modelId || m.name,
        requester: p?.requester || 'openai-chat-completions',
        hasApiKey: !!p?.apiKey, ready: !!p && !!this.safeBaseUrl(p.baseUrl),
      };
    });
  }

  resolve(name?: string): ResolvedModel | null {
    const c = this.cfg.getConsole();
    const target = name || c.llm.defaultModel;
    const model = c.models.find((m) => m.name === target) || (name ? null : c.models[0]);
    if (!model) return null;
    const provider = c.providers.find((p) => p.name === model.provider) || c.providers[0];
    if (!provider) return null;
    const baseUrl = this.safeBaseUrl(provider.baseUrl);
    if (!baseUrl) return null;
    return {
      model, provider, baseUrl,
      requester: provider.requester || 'openai-chat-completions',
      apiKey: provider.apiKey || '',
      timeoutMs: provider.timeoutMs || 20000,
    };
  }

  /** 只允许 http(s)，禁止内嵌 userinfo / query / hash，避免管理员误填造成请求外泄。 */
  private safeBaseUrl(raw?: string): string | null {
    if (!raw || !raw.trim()) return null;
    try {
      const u = new URL(raw.trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
      if (u.username || u.password) return null;
      u.search = '';
      u.hash = '';
      return u.toString().replace(/\/+$/, '');
    } catch {
      return null;
    }
  }

  private endpoint(base: string, path: string): string {
    return base.endsWith(path) ? base : base + path;
  }

  private build(r: ResolvedModel, messages: LlmMessage[]): BuiltRequest {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const turns = messages.filter((m) => m.role !== 'system');
    const modelId = r.model.modelId || r.model.name;

    if (r.requester === 'anthropic-messages') {
      return {
        url: r.baseUrl.endsWith('/v1') ? `${r.baseUrl}/messages` : this.endpoint(r.baseUrl, '/v1/messages'),
        headers: {
          'content-type': 'application/json',
          'x-api-key': r.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: {
          model: modelId,
          max_tokens: r.model.maxTokens || 2048,
          temperature: r.model.temperature ?? 0.7,
          ...(system ? { system } : {}),
          messages: turns.map((m) => ({ role: m.role, content: m.content })),
        },
      };
    }
    if (r.requester === 'gemini-generate-content') {
      const key = r.apiKey ? `?key=${encodeURIComponent(r.apiKey)}` : '';
      const root = r.baseUrl.endsWith('/v1beta') ? r.baseUrl : `${r.baseUrl}/v1beta`;
      return {
        url: `${root}/models/${encodeURIComponent(modelId)}:generateContent${key}`,
        headers: { 'content-type': 'application/json' },
        body: {
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: turns.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
          generationConfig: {
            temperature: r.model.temperature ?? 0.7,
            maxOutputTokens: r.model.maxTokens || 2048,
          },
        },
      };
    }
    return {
      url: this.endpoint(r.baseUrl, '/chat/completions'),
      headers: {
        'content-type': 'application/json',
        ...(r.apiKey ? { authorization: `Bearer ${r.apiKey}` } : {}),
      },
      body: {
        model: modelId,
        temperature: r.model.temperature ?? 0.7,
        max_tokens: r.model.maxTokens || 2048,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
      },
    };
  }

  private extract(requester: LlmRequester, json: Record<string, any>): string {
    if (requester === 'anthropic-messages') {
      return (json.content || []).filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('\n').trim();
    }
    if (requester === 'gemini-generate-content') {
      return (json.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || '').join('').trim();
    }
    return String(json.choices?.[0]?.message?.content || '').trim();
  }

  /**
   * 调用一次模型并返回纯文本；失败抛错，由调用方决定是否回落文案。
   *
   * context 带上会话归属，落进 bot_llm_call（对齐上游 monitoring_llm_calls）。
   */
  async chat(
    modelName: string,
    messages: LlmMessage[],
    timeoutOverride?: number,
    context?: {
      sessionId?: string;
      botId?: string;
      botName?: string;
      pipelineId?: string;
      pipelineName?: string;
      messageId?: string;
    },
  ): Promise<string> {
    const r = this.resolve(modelName);
    if (!r) throw new Error('未配置可用的模型或供应商（检查 baseUrl / 模型关联）');
    const { url, headers, body } = this.build(r, messages);
    // 网关查询超时 60s，这里留足余量：取三者最小值且不超过 55s。
    const timeout = Math.min(r.timeoutMs, timeoutOverride || this.settings().timeoutMs || 20000, 55000);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    const started = Date.now();
    try {
      const resp = await fetch(url, {
        method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal,
      });
      const text = await resp.text();
      if (!resp.ok) {
        throw new Error(`模型请求失败 HTTP ${resp.status}: ${text.slice(0, 300)}`);
      }
      let json: Record<string, any>;
      try { json = JSON.parse(text); }
      catch { throw new Error(`模型响应不是合法 JSON: ${text.slice(0, 200)}`); }
      const content = this.extract(r.requester, json);
      if (!content) throw new Error('模型响应无文本内容');
      const ms = Date.now() - started;
      this.diag.record('llm', `模型 ${r.model.name} 调用成功 (${ms}ms)`, {
        detail: { model: r.model.name, requester: r.requester, ms },
      });
      // 真实 token 用量：三种协议的 usage 字段各自解析，供应商没返回就是 0，不估算。
      const usage = extractUsage(r.requester, json);
      await this.monitorStore?.insertLlmCall({
        modelName: r.model.name,
        timestamp: started,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        totalTokens: usage.totalTokens,
        durationMs: ms,
        status: 'success',
        botId: context?.botId,
        botName: context?.botName,
        pipelineId: context?.pipelineId,
        pipelineName: context?.pipelineName,
        sessionId: context?.sessionId,
        messageId: context?.messageId,
        details: { requester: r.requester },
      });
      return content;
    } catch (e) {
      const message = (e as Error).message || String(e);
      const ms = Date.now() - started;
      this.diag.record('llm-error', `模型调用失败: ${message.slice(0, 200)}`, {
        detail: {
          model: r.model.name, requester: r.requester, ms,
          ...(context?.sessionId ? { session: context.sessionId } : {}),
          ...(context?.botName ? { botName: context.botName } : {}),
          ...(context?.pipelineId ? { pipelineId: context.pipelineId } : {}),
          ...(context?.pipelineName ? { pipelineName: context.pipelineName } : {}),
        },
        ...(context?.botId ? { botId: context.botId } : {}),
        ...(context?.sessionId ? { sessionId: context.sessionId } : {}),
      });
      await this.monitorStore?.insertLlmCall({
        modelName: r.model.name,
        timestamp: started,
        durationMs: ms,
        status: 'error',
        botId: context?.botId,
        botName: context?.botName,
        pipelineId: context?.pipelineId,
        pipelineName: context?.pipelineName,
        sessionId: context?.sessionId,
        messageId: context?.messageId,
        errorMessage: message,
        details: { requester: r.requester },
      });
      this.logger.warn(`模型 ${r.model.name} 调用失败: ${message}`);
      if (message.startsWith('模型请求失败 HTTP') || message.startsWith('模型响应')) throw e;
      throw describeNetError('模型请求', e);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 管理端连通性测试：不抛错，返回耗时与内容摘要。 */
  async test(modelName: string, prompt: string): Promise<Record<string, unknown>> {
    const started = Date.now();
    const r = this.resolve(modelName);
    if (!r) return { ok: false, error: '未配置可用的模型或供应商' };
    try {
      const content = await this.chat(r.model.name, [
        { role: 'system', content: '你是连通性测试助手，请简短回应。' },
        { role: 'user', content: (prompt || '你好，请回复“连接正常”').slice(0, 500) },
      ]);
      return {
        ok: true, content: content.slice(0, 1000), ms: Date.now() - started,
        model: r.model.name, requester: r.requester,
      };
    } catch (e) {
      return { ok: false, error: (e as Error).message, ms: Date.now() - started, model: r.model.name };
    }
  }
}

/**
 * 从模型响应里取真实 token 用量。
 *
 * 三种协议的 usage 字段各不相同：
 *  - OpenAI 兼容：usage.prompt_tokens / completion_tokens / total_tokens
 *  - Anthropic：usage.input_tokens / output_tokens
 *  - Gemini：usageMetadata.promptTokenCount / candidatesTokenCount / totalTokenCount
 *
 * 供应商没返回 usage 时全为 0——不估算、不伪造。
 */
export function extractUsage(
  requester: LlmRequester,
  json: Record<string, any>,
): { inputTokens: number; outputTokens: number; totalTokens: number } {
  const num = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };
  let input = 0;
  let output = 0;
  let total = 0;
  if (requester === 'anthropic-messages') {
    const u = json?.usage || {};
    input = num(u.input_tokens);
    output = num(u.output_tokens);
  } else if (requester === 'gemini-generate-content') {
    const u = json?.usageMetadata || {};
    input = num(u.promptTokenCount);
    output = num(u.candidatesTokenCount);
    total = num(u.totalTokenCount);
  } else {
    const u = json?.usage || {};
    input = num(u.prompt_tokens);
    output = num(u.completion_tokens);
    total = num(u.total_tokens);
  }
  if (!total) total = input + output;
  return { inputTokens: input, outputTokens: output, totalTokens: total };
}
