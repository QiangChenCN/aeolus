import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { BI_AI_ACTIONS, type BiAiAction, type BiAiAgent } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';

interface AgentRow {
  id: string;
  name: string;
  description: string;
  actions: string | string[];
  dataset_ids: string | string[];
  enabled: boolean;
  owner: string;
  created_at: string;
}

const COLUMNS = `id, name, description, actions, dataset_ids, enabled, owner, created_at::text`;

/** BI AI Agent：身份、动作白名单与数据集白名单；不提权，数据权限始终取调用者会话。 */
@Injectable()
export class BiAiAgentService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
  ) {}

  readonly defaultAgent: BiAiAgent = {
    id: 'bi-assistant',
    name: 'BI 助手',
    description: '内置助手；不额外放宽数据权限',
    actions: [...BI_AI_ACTIONS],
    datasetIds: [],
    enabled: true,
    owner: 'system',
    createdAt: '',
  };

  async list(): Promise<BiAiAgent[]> {
    const rows = await this.pg.query<AgentRow>(`SELECT ${COLUMNS} FROM bi_ai_agent ORDER BY created_at DESC`);
    return rows.map((r) => this.map(r));
  }

  async create(input: Record<string, any>, actor: string): Promise<BiAiAgent> {
    const id = String(input?.id || '').trim() || randomUUID();
    if (id === this.defaultAgent.id) throw new BizError('内置 Agent ID 不可占用');
    if (await this.pg.queryOne('SELECT 1 FROM bi_ai_agent WHERE id=$1', [id])) throw new BizError('Agent ID 已存在');
    const name = String(input?.name || '').trim();
    if (!name) throw new BizError('请填写 Agent 名称');
    const actions = this.actionsOf(input?.actions);
    const datasetIds = this.datasetsOf(input?.datasetIds);
    await this.pg.query(
      `INSERT INTO bi_ai_agent (id, name, description, actions, dataset_ids, enabled, owner)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7)`,
      [id, name, String(input?.description || '').slice(0, 500), JSON.stringify(actions),
        JSON.stringify(datasetIds), input?.enabled !== false, actor],
    );
    await this.audit.record({
      username: actor, action: 'ai.agent.create', objectType: 'ai-agent', objectId: id,
      detail: { name, actions, datasetIds },
    });
    return this.get(id);
  }

  async get(id: string): Promise<BiAiAgent> {
    const row = await this.pg.queryOne<AgentRow>(`SELECT ${COLUMNS} FROM bi_ai_agent WHERE id=$1`, [id]);
    if (!row) throw new BizError('Agent 不存在');
    return this.map(row);
  }

  async update(id: string, input: Record<string, any>, actor: string): Promise<BiAiAgent> {
    await this.get(id);
    const name = input?.name === undefined ? undefined : String(input.name).trim();
    if (name !== undefined && !name) throw new BizError('请填写 Agent 名称');
    const current = await this.get(id);
    await this.pg.query(
      `UPDATE bi_ai_agent SET name=$2, description=$3, actions=$4::jsonb, dataset_ids=$5::jsonb,
         enabled=$6, updated_at=now() WHERE id=$1`,
      [id, name ?? current.name,
        String(input?.description ?? current.description).slice(0, 500),
        JSON.stringify(input?.actions === undefined ? current.actions : this.actionsOf(input.actions)),
        JSON.stringify(input?.datasetIds === undefined ? current.datasetIds : this.datasetsOf(input.datasetIds)),
        input?.enabled === undefined ? current.enabled : input.enabled !== false],
    );
    await this.audit.record({ username: actor, action: 'ai.agent.update', objectType: 'ai-agent', objectId: id });
    return this.get(id);
  }

  async toggle(id: string, enabled: boolean, actor: string): Promise<BiAiAgent> {
    await this.get(id);
    await this.pg.query('UPDATE bi_ai_agent SET enabled=$2, updated_at=now() WHERE id=$1', [id, enabled]);
    await this.audit.record({
      username: actor, action: enabled ? 'ai.agent.enable' : 'ai.agent.disable',
      objectType: 'ai-agent', objectId: id,
    });
    return this.get(id);
  }

  async remove(id: string, actor: string): Promise<{ ok: true }> {
    await this.get(id);
    await this.pg.query('DELETE FROM bi_ai_agent WHERE id=$1', [id]);
    await this.audit.record({ username: actor, action: 'ai.agent.delete', objectType: 'ai-agent', objectId: id });
    return { ok: true };
  }

  /** 无 agentId 时使用内置助手；显式 Agent 必须存在且启用。 */
  async resolve(agentId: string | undefined): Promise<BiAiAgent> {
    if (!agentId || agentId === this.defaultAgent.id) return this.defaultAgent;
    const agent = await this.get(String(agentId));
    if (!agent.enabled) throw new BizError(`Agent 已停用：${agent.name}`);
    return agent;
  }

  assertAction(agent: BiAiAgent, action: BiAiAction): void {
    if (!agent.actions.includes(action)) throw new BizError(`Agent「${agent.name}」未授权动作：${action}`);
  }

  assertDataset(agent: BiAiAgent, datasetId: string): void {
    if (agent.datasetIds.length && !agent.datasetIds.includes(datasetId)) {
      throw new BizError(`Agent「${agent.name}」不可访问数据集：${datasetId}`);
    }
  }

  private actionsOf(raw: unknown): BiAiAction[] {
    if (!Array.isArray(raw)) return [...BI_AI_ACTIONS];
    const actions = raw.map((a) => String(a)).filter((a): a is BiAiAction => BI_AI_ACTIONS.includes(a as BiAiAction));
    return [...new Set(actions)];
  }

  private datasetsOf(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map((d) => String(d).trim()).filter(Boolean))].slice(0, 100);
  }

  private map(r: AgentRow): BiAiAgent {
    const parse = (v: string | string[]): string[] => {
      if (Array.isArray(v)) return v;
      try { return JSON.parse(v || '[]') as string[]; } catch { return []; }
    };
    return {
      id: r.id, name: r.name, description: r.description,
      actions: parse(r.actions) as BiAiAction[], datasetIds: parse(r.dataset_ids),
      enabled: !!r.enabled, owner: r.owner, createdAt: r.created_at,
    };
  }
}
