import { Injectable } from '@nestjs/common';
import { BotConfigService, SECRET_MASK } from './bot-config.service.js';
import { BotConsoleData, SYSTEM_COMMANDS } from './bot-console.types.js';
import { BotSessionService } from './bot-policy.js';
import { BotLlmService } from './bot-llm.service.js';

export type ConsoleSection = 'providers' | 'models' | 'knowledge' | 'extensions';
export type ConsoleOp = 'add' | 'remove' | 'update';

export interface ConsoleHit {
  base: string;
  title: string;
  snippet: string;
  /** 原文（截断 1200 字），供模型回落注入上下文 */
  content?: string;
}

/**
 * 控制台管理面：LangBot Provider/Model、Knowledge Base、Extension 的配置层。
 *
 * 只做清单登记与本地全文检索，不加载外部代码、不发起模型调用；
 * 所有数据与凭据/实例覆盖共用 bot_config.json 的原子写，保持「保留现有数据」。
 */
@Injectable()
export class BotConsoleService {
  constructor(
    private readonly cfg: BotConfigService,
    private readonly sessions: BotSessionService,
    private readonly llm: BotLlmService,
  ) {}

  /** 对外视图：apiKey 只回 ****** 占位与是否配置的布尔值，明文绝不经过 /bot/console。 */
  overview(): Record<string, unknown> {
    const c = this.cfg.getConsole();
    return {
      ok: true,
      ...c,
      providers: c.providers.map((p) => ({
        ...p,
        apiKey: p.apiKey ? SECRET_MASK : '',
        hasApiKey: !!p.apiKey,
      })),
      models: this.llm.listModels(),
      commands: [...SYSTEM_COMMANDS],
      sessions: this.sessions.stats(),
    };
  }

  mutate(section: ConsoleSection, op: ConsoleOp, payload: Record<string, unknown>): Record<string, unknown> {
    const name = typeof payload.name === 'string' ? payload.name.trim().slice(0, 128) : '';
    if (!name) throw new Error('名称不能为空');
    const current = this.cfg.getConsole();
    const list = current[section] as unknown as Array<Record<string, unknown>>;
    const exists = list.some((x) => x.name === name);
    let input = payload;
    // 与凭据分组同范式：提交 ****** / 空串表示沿用已保存的 API Key。
    if (section === 'providers' && (op === 'add' || op === 'update')) {
      const key = payload.apiKey;
      if (key === undefined || key === '' || key === SECRET_MASK) {
        input = { ...payload, apiKey: (list.find((x) => x.name === name)?.apiKey as string) || '' };
      }
    }
    let next: BotConsoleData;
    if (op === 'add') {
      if (exists) throw new Error('名称已存在: ' + name);
      next = { ...current, [section]: [...list, input] };
    } else if (op === 'remove') {
      next = { ...current, [section]: list.filter((x) => x.name !== name) };
    } else {
      if (!exists) throw new Error('名称不存在: ' + name);
      next = { ...current, [section]: list.map((x) => (x.name === name ? { ...x, ...input } : x)) };
    }
    this.cfg.saveConsole(next);
    return this.overview();
  }

  /** 保存 LLM 回落设置；归一化由 normalizeConsole 完成。 */
  saveLlmSettings(patch: Record<string, unknown>): Record<string, unknown> {
    const c = this.cfg.getConsole();
    this.cfg.saveConsole({ ...c, llm: { ...c.llm, ...patch } } as unknown as BotConsoleData);
    return this.overview();
  }

  async testModel(model: string, prompt: string): Promise<Record<string, unknown>> {
    return this.llm.test(model, prompt);
  }

  /** 本地全文检索：大小写不敏感，命中处前后各取 40 字作为片段。 */
  search(q: string, base = ''): { ok: boolean; hits: ConsoleHit[] } {
    const needle = q.trim().toLowerCase().slice(0, 200);
    const hits: ConsoleHit[] = [];
    if (!needle) return { ok: true, hits };
    for (const kb of this.cfg.getConsole().knowledge) {
      if (base && kb.name !== base) continue;
      for (const doc of kb.documents || []) {
        const text = String(doc.content || '');
        const at = text.toLowerCase().indexOf(needle);
        if (at < 0) continue;
        const from = Math.max(0, at - 40);
        hits.push({
          base: kb.name,
          title: doc.title,
          snippet: (from ? '…' : '') + text.slice(from, at + needle.length + 40) + '…',
          content: text.slice(0, 1200),
        });
        if (hits.length >= 50) return { ok: true, hits };
      }
    }
    return { ok: true, hits };
  }
}
