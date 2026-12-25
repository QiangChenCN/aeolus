import { Injectable } from '@nestjs/common';
import { BotMessageContext, BotMiddleware, stageEnabled } from './bot-pipeline.js';
import { BotConfigService } from './bot-config.service.js';
import { BotDiagnosticsService } from './bot-diagnostics.service.js';
import { BotLlmService } from './bot-llm.service.js';
import { BotSessionService, sessionIdOf } from './bot-policy.js';
import { BotConsoleService, type ConsoleHit } from './bot-console.service.js';
import { BotToolCallService } from './bot-tool-call.service.js';
import { LlmMessage, LlmSettings } from './bot-console.types.js';
import { USAGE_HINT } from './impls/std-achievement/std-achievement.bot.js';

/**
 * 模型回落处理器：把会话上下文接到消息管线上。
 *
 * 放在管线末尾，先执行完规则处理器再决策，保持 DispatchMiddleware
 * 「最后一个非空回复胜出」的语义：只在规则处理器无回复、返回用法提示，
 * 或（可选）返回错误态时接管，绝不覆盖正常业务结果。
 * 命令/策略拦截不调用 next()，因此本中间件不会执行，命令回复不会被改写。
 *
 * 由于 PolicyMiddleware 位于本中间件之前，其出口处理会在 next() 返回后生效，
 * 模型回复同样经过 @/引用/延迟/渠道能力降级。
 */
@Injectable()
export class LlmFallbackMiddleware implements BotMiddleware {
  readonly name = 'llmFallback';

  constructor(
    private readonly cfg: BotConfigService,
    private readonly llm: BotLlmService,
    private readonly sessions: BotSessionService,
    private readonly diag: BotDiagnosticsService,
    private readonly consoleSvc: BotConsoleService,
    private readonly toolCalls: BotToolCallService,
  ) {}

  async handle(ctx: BotMessageContext, next: () => Promise<void>): Promise<void> {
    await next();
    // 回复后阶段可关：关掉后不再用模型兜底。
    if (!stageEnabled(ctx, 'respback')) return;
    const settings = this.cfg.getConsole().llm;
    if (!settings.enabled || !settings.defaultModel) return;
    if (!this.shouldFallback(ctx, settings)) return;

    const text = String(ctx.msg.rawText || '').trim();
    if (!text) return;
    const session = sessionIdOf(ctx.msg);
    const messages: LlmMessage[] = [];
    if (settings.systemPrompt) messages.push({ role: 'system', content: settings.systemPrompt });
    const modelPrompt = this.cfg.getConsole().models.find((m) => m.name === settings.defaultModel)?.systemPrompt;
    if (modelPrompt) messages.push({ role: 'system', content: modelPrompt });
    // RAG：命中片段作为 system 消息注入（三条协议都会抽到 system 位），并要求模型标注来源。
    // 检索失败不影响主链路：无命中就不注入，模型按需回答。
    const sources: string[] = [];
    // 会话归属（机器人 / 流水线）：工具调用与模型调用记录共用同一份。
    const meta = this.sessions.metaOf(session);
    if (settings.ragEnabled && settings.ragTopK > 0) {
      // 知识库检索是本项目真实存在的工具调用（source=knowledge），落进工具调用表。
      const started = Date.now();
      let hits: ConsoleHit[] = [];
      let searchError = '';
      try {
        hits = this.consoleSvc.search(text).hits.slice(0, settings.ragTopK);
      } catch (e) {
        searchError = (e as Error).message || String(e);
      }
      await this.toolCalls.record({
        toolName: 'knowledge_search',
        toolSource: 'knowledge',
        durationMs: Date.now() - started,
        status: searchError ? 'error' : 'success',
        botId: meta.botId,
        botName: meta.botName,
        pipelineId: meta.pipelineId,
        pipelineName: meta.pipelineName,
        sessionId: session,
        messageId: ctx.msg.msgId || '',
        args: { query: text.slice(0, 200), topK: settings.ragTopK },
        result: searchError ? null : { hits: hits.length, sources: hits.map((h) => `${h.base}/${h.title}`) },
        errorMessage: searchError || null,
      });
      if (hits.length) {
        const block = hits
          .map((h, i) => `[${i + 1}] ${h.base}/${h.title}\n${h.content || h.snippet}`)
          .join('\n\n');
        messages.push({
          role: 'system',
          content: `以下是内部知识库检索结果，回答时优先依据它们，并在末尾用 [编号] 标注来源；无相关内容时如实说明：\n${block}`,
        });
        sources.push(...hits.map((h, i) => `[${i + 1}] ${h.base}/${h.title}`));
      }
    }
    const history = this.sessions.history(session, settings.maxHistory, settings.historyTtlMin);
    messages.push(...history);
    messages.push({ role: 'user', content: text });

    try {
      const content = await this.llm.chat(settings.defaultModel, messages, settings.timeoutMs, {
        sessionId: session,
        botId: meta.botId,
        botName: meta.botName,
        pipelineId: meta.pipelineId,
        pipelineName: meta.pipelineName,
        messageId: ctx.msg.msgId || '',
      });
      this.sessions.append(session, 'user', text);
      this.sessions.append(session, 'assistant', content);
      const full = sources.length ? `${content}\n\n来源：${sources.join(' ')}` : content;
      ctx.reply = { kind: 'text', content: full.slice(0, 8000), state: 'ok' };
      // 成功事件由 BotLlmService 统一记录（含耗时），此处只把上下文规模留作排障元数据。
      ctx.metadata.llmContext = history.length;
      ctx.metadata.llmRagHits = sources.length;
      // 24h 计数：模型真正产出了回复 → 这条消息归 ai（覆盖规则处理器的 plugin 默认分类）。
      const route = ctx.metadata.routeRoute as { botId: string; bindingId: string; category: string } | undefined;
      if (route) route.category = 'ai';
      else ctx.metadata.routeRoute = { botId: '', bindingId: '', category: 'ai' };
    } catch (e) {
      const message = (e as Error).message || String(e);
      this.diag.record('llm-error', `模型回落失败: ${message.slice(0, 200)}`, {
        channel: ctx.ref, ref: ctx.ref,
        ...(meta.botId ? { botId: meta.botId } : {}),
        sessionId: session,
        detail: {
          session, model: settings.defaultModel, stage: 'fallback',
          ...(meta.botName ? { botName: meta.botName } : {}),
          ...(meta.pipelineId ? { pipelineId: meta.pipelineId } : {}),
          ...(meta.pipelineName ? { pipelineName: meta.pipelineName } : {}),
        },
      });
      // 有原回复就保留规则处理器的文案（用法提示/错误提示），无回复才给兜底。
      if (!ctx.reply) {
        ctx.reply = { kind: 'text', content: '智能助手暂时不可用，请稍后重试。', state: 'error' };
      }
    }
  }

  private shouldFallback(ctx: BotMessageContext, settings: LlmSettings): boolean {
    const r = ctx.reply;
    if (!r) return true;
    if (settings.fallbackOnHint && r.content === USAGE_HINT) return true;
    if (settings.fallbackOnError && r.state === 'error') return true;
    return false;
  }
}
