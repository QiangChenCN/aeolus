import { Injectable } from '@nestjs/common';
import {
  BI_AI_MCP_TOOLS,
  type BiAiAgent,
  type BiAiAskResponse,
  type BiAiChartSuggestion,
  type BiAiDashboardSuggestion,
  type BiAiInsight,
  type BiAiInsightResponse,
  type BiAiSettings,
  type BiQuery,
} from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';
import { BiAuditService } from '../governance/bi-audit.service.js';
import { BiDatasetService } from '../dataset/bi-dataset.service.js';
import { BiQueryService, type BiQueryContext } from '../query/bi-query.service.js';
import { BiNlService } from '../semantic/bi-nl.service.js';
import { BiAiAgentService } from './bi-ai-agent.service.js';

const DEFAULT_SETTINGS: BiAiSettings = { enabled: true, maxRows: 2000, provider: 'rule-based' };
const TIME_RE = /date|time|日期|时间|stat_/i;
const NUM_RE = /int|float|numeric|decimal|double|bigint|real/i;

interface Col { name: string; label?: string; type?: string; kind?: string }
interface SettingRow { key: string; value: string | Record<string, unknown> }

/**
 * Phase 8 BI AI：规则引擎 + 可替换模型接口。
 * 关键边界：不直连业务库、不生成 SQL 执行；所有查询都经 BiQueryService.run
 * 的对象权限 / RLS / 数据范围校验，Agent 只能收窄不能提权。
 */
@Injectable()
export class BiAiService {
  constructor(
    private readonly pg: PgService,
    private readonly audit: BiAuditService,
    private readonly datasets: BiDatasetService,
    private readonly queries: BiQueryService,
    private readonly nl: BiNlService,
    private readonly agents: BiAiAgentService,
  ) {}

  async settings(): Promise<BiAiSettings> {
    const rows = await this.pg.query<SettingRow>('SELECT key, value FROM bi_ai_setting');
    const out = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      try {
        const value = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
        if (row.key === 'enabled') out.enabled = value !== false;
        if (row.key === 'maxRows') out.maxRows = Math.min(20000, Math.max(100, Number(value) || 2000));
        if (row.key === 'provider') out.provider = String(value || DEFAULT_SETTINGS.provider);
      } catch { /* 忽略损坏配置项 */ }
    }
    return out;
  }

  async saveSettings(input: Record<string, any>, actor: string): Promise<BiAiSettings> {
    const next: Record<string, unknown> = {};
    if (input?.enabled !== undefined) next.enabled = input.enabled !== false;
    if (input?.maxRows !== undefined) {
      next.maxRows = Math.min(20000, Math.max(100, Math.floor(Number(input.maxRows) || 2000)));
    }
    if (input?.provider !== undefined) next.provider = String(input.provider).slice(0, 60) || DEFAULT_SETTINGS.provider;
    for (const [key, value] of Object.entries(next)) {
      await this.pg.query(
        `INSERT INTO bi_ai_setting (key, value, updated_at) VALUES ($1,$2::jsonb,now())
         ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`,
        [key, JSON.stringify(value)],
      );
    }
    await this.audit.record({
      username: actor, action: 'ai.settings.update', objectType: 'ai-setting', objectId: 'global', detail: next,
    });
    return this.settings();
  }

  async ask(input: Record<string, any>, actor: string, ctx: BiQueryContext): Promise<BiAiAskResponse> {
    const cfg = await this.assertEnabled();
    const agent = await this.agentOf(input?.agentId, 'ask');
    const question = String(input?.question || '').trim();
    if (!question) throw new BizError('请输入自然语言问题');
    const parsed = await this.nl.parse(question, input?.datasetId, actor);
    const base: BiAiAskResponse = {
      question, datasetId: parsed.datasetId, ast: parsed.ast, confidence: parsed.confidence,
      explanation: parsed.explanation, suggestions: parsed.suggestions,
      needsBuilder: parsed.needsBuilder, agentId: agent.id,
    };
    if (!parsed.ast || input?.execute === false) return base;
    this.agents.assertDataset(agent, parsed.datasetId);
    const ast = this.clampAst(parsed.ast, cfg.maxRows);
    const result = await this.runAst(ast, ctx, actor, agent);
    await this.audit.record({
      username: actor, action: 'ai.ask', objectType: 'ai-agent', objectId: agent.id,
      detail: { datasetId: parsed.datasetId, confidence: parsed.confidence, rows: result.rows.length },
    });
    return { ...base, result: {
      columns: result.columns, rows: result.rows, total: result.total,
      truncated: result.truncated, elapsedMs: result.elapsedMs,
    } };
  }

  async suggestChart(input: Record<string, any>, actor: string, ctx: BiQueryContext): Promise<BiAiChartSuggestion> {
    await this.assertEnabled();
    const agent = await this.agentOf(input?.agentId, 'chart');
    const { datasetId, columns, ast, queryId } = await this.resolveColumns(input, actor, ctx, agent);
    const question = String(input?.question || '').trim();
    const timeField = columns.find((c) => TIME_RE.test(`${c.name}${c.kind || ''}`))?.name;
    const dimension = columns.find((c) => c.kind === 'dimension' && c.name !== timeField)?.name
      || columns.find((c) => c.name !== timeField)?.name || '';
    const metrics = ast?.metrics?.map((m) => m.alias || m.field).filter(Boolean) || [];
    const numeric = columns.filter((c) => NUM_RE.test(String(c.type || ''))).map((c) => c.name);
    const yFields = [...new Set([...metrics, ...numeric])].slice(0, 2);
    const type = this.chartTypeOf(question, yFields.length, !!timeField);
    const config = {
      type,
      xField: type === 'table' ? undefined : (timeField && /趋势|时间|变化/.test(question) ? timeField : dimension || timeField),
      yFields,
      title: question ? question.slice(0, 80) : undefined,
      legend: true,
      tooltip: true,
      ...(type === 'pivot' && dimension && yFields[0]
        ? { pivot: { rowFields: [dimension], valueField: yFields[0], agg: 'sum' as const } } : {}),
    };
    const suggestion: BiAiChartSuggestion = {
      name: question ? `${question.slice(0, 20)} · AI 图表` : 'AI 推荐图表',
      config,
      reason: `按问题关键词与字段语义推荐 ${type}；Y 字段来自指标别名/数值列，X 字段优先时间或维度`,
      datasetId,
      ...(queryId ? { queryId } : {}),
    };
    await this.audit.record({
      username: actor, action: 'ai.chart_suggest', objectType: 'ai-agent', objectId: agent.id,
      detail: { datasetId, queryId: queryId || null, type },
    });
    return suggestion;
  }

  async suggestDashboard(input: Record<string, any>, actor: string, _ctx: BiQueryContext): Promise<BiAiDashboardSuggestion> {
    await this.assertEnabled();
    const agent = await this.agentOf(input?.agentId, 'dashboard');
    const chartIds = (Array.isArray(input?.chartIds) ? input.chartIds : []).map(String).slice(0, 20);
    const queryIds = (Array.isArray(input?.queryIds) ? input.queryIds : []).map(String).slice(0, 20);
    if (!chartIds.length && !queryIds.length) throw new BizError('请至少提供一个图表或查询 ID');
    const refs = [
      ...chartIds.map((id) => ({ type: 'chart' as const, refKey: 'chartId' as const, id })),
      ...queryIds.map((id) => ({ type: 'table' as const, refKey: 'queryId' as const, id })),
    ];
    let datasetId = String(input?.datasetId || '');
    if (!datasetId && queryIds[0]) {
      const saved = await this.queries.getSaved(queryIds[0]);
      datasetId = String((saved.ast as BiQuery)?.datasetId || '');
    }
    if (datasetId) this.agents.assertDataset(agent, datasetId);
    let timeField = '';
    if (datasetId) {
      const ds = await this.datasets.get(datasetId);
      timeField = (ds.fields || []).find((f) => f.kind === 'time')?.name || '';
    }
    const items = refs.map((ref, i) => ({
      id: `ai-${ref.type}-${i}`,
      type: ref.type,
      [ref.refKey]: ref.id,
      title: ref.id,
      layout: { x: (i % 2) * 6, y: Math.floor(i / 2) * 4, w: 6, h: 4 },
    }));
    const config = {
      id: '',
      name: String(input?.name || 'AI 推荐看板').slice(0, 120),
      items,
      filters: timeField ? [{
        id: 'ai-time', name: '统计时间', field: timeField, op: 'between' as const,
        control: 'date' as const, appliesTo: items.map((item) => item.id),
      }] : [],
      layoutMode: 'grid' as const,
      description: '由 BI AI 生成；字段与时间筛选取自数据集语义层',
      interactions: { linkage: true, drilldown: true },
      version: 1,
    };
    await this.audit.record({
      username: actor, action: 'ai.dashboard_suggest', objectType: 'ai-agent', objectId: agent.id,
      detail: { chartIds, queryIds, items: items.length },
    });
    return { name: config.name, config, reason: '按组件引用与语义层时间字段生成 12 栅格布局' };
  }

  async insights(input: Record<string, any>, actor: string, ctx: BiQueryContext): Promise<BiAiInsightResponse> {
    const cfg = await this.assertEnabled();
    const agent = await this.agentOf(input?.agentId, 'insights');
    const resolved = await this.resolveAst(input, actor, ctx, agent);
    const ast = this.clampAst(resolved.ast, Math.min(cfg.maxRows, 500));
    const result = await this.runAst(ast, ctx, actor, agent);
    const columns = result.columns as Col[];
    const metricNames = ast.metrics.map((m) => m.alias || m.field).filter(Boolean);
    const insights = this.analyze(columns, result.rows, Boolean(resolved.parsed?.needsBuilder), metricNames);
    await this.audit.record({
      username: actor, action: 'ai.insights', objectType: 'ai-agent', objectId: agent.id,
      detail: { datasetId: resolved.datasetId, insights: insights.length, rows: result.rows.length },
    });
    return {
      datasetId: resolved.datasetId, ast, insights, rowCount: result.rows.length, agentId: agent.id,
    };
  }

  async research(input: Record<string, any>, actor: string, ctx: BiQueryContext): Promise<BiAiInsightResponse> {
    const cfg = await this.assertEnabled();
    const agent = await this.agentOf(input?.agentId, 'research');
    const resolved = await this.resolveAst(input, actor, ctx, agent);
    const dataset = await this.datasets.get(resolved.datasetId);
    const dimensions = (dataset.fields || [])
      .filter((f) => (f.kind === 'dimension' || f.kind === 'time') && !/raw|json|payload/i.test(f.name))
      .slice(0, 3);
    const metric = resolved.ast.metrics[0];
    const insights: BiAiInsight[] = [{
      kind: 'summary',
      title: '研究范围',
      detail: `围绕 ${dimensions.length} 个语义维度展开对比，每次最多取 3 组 Top 结果`,
      severity: 'info',
    }];
    for (const dim of dimensions) {
      if (!metric) break;
      const ast: BiQuery = {
        ...resolved.ast,
        dimensions: [dim.name],
        metrics: [metric],
        limit: 3,
        offset: 0,
        sort: [{ field: metric.alias || metric.field, direction: 'desc' }],
      };
      const result = await this.runAst(this.clampAst(ast, Math.min(cfg.maxRows, 100)), ctx, actor, agent);
      const top = result.rows.slice(0, 3).map((r) =>
        `${String(r[dim.name] ?? '').slice(0, 40)}:${this.num(r[metric.alias || metric.field])}`);
      insights.push({
        kind: 'distribution',
        title: `${dim.label || dim.name} 分布`,
        detail: top.length ? top.join(' · ') : '暂无数据',
        severity: 'info',
      });
    }
    await this.audit.record({
      username: actor, action: 'ai.research', objectType: 'ai-agent', objectId: agent.id,
      detail: { datasetId: resolved.datasetId, dimensions: dimensions.map((d) => d.name) },
    });
    return {
      datasetId: resolved.datasetId, ast: resolved.ast, insights, rowCount: insights.length, agentId: agent.id,
    };
  }

  mcpTools() {
    return BI_AI_MCP_TOOLS;
  }

  async mcpCall(name: string, args: Record<string, any>, actor: string, ctx: BiQueryContext): Promise<unknown> {
    await this.assertEnabled();
    const agent = await this.agentOf(args?.agentId, 'mcp');
    const datasetId = String(args?.datasetId || '');
    if (datasetId) this.agents.assertDataset(agent, datasetId);
    let result: unknown;
    switch (name) {
      case 'bi_describe_dataset': {
        if (datasetId) {
          const ds = await this.datasets.get(datasetId);
          result = { id: ds.id, name: ds.name, sourceRef: ds.sourceRef, fields: ds.fields };
        } else {
          result = (await this.datasets.list()).map((d) => ({ id: d.id, name: d.name, sourceRef: d.sourceRef }));
        }
        break;
      }
      case 'bi_ai_ask':
        result = await this.ask({ ...args, agentId: agent.id }, actor, ctx);
        break;
      case 'bi_run_query': {
        const saved = args?.queryId ? await this.queries.getSaved(String(args.queryId)) : null;
        const ast = (args?.ast || saved?.ast) as BiQuery | undefined;
        if (!ast?.datasetId) throw new BizError('请提供 ast 或 queryId');
        this.agents.assertDataset(agent, String(ast.datasetId));
        const cfg = await this.settings();
        const out = await this.runAst(this.clampAst(ast, cfg.maxRows), ctx, actor, agent);
        result = { columns: out.columns, rows: out.rows, total: out.total, truncated: out.truncated };
        break;
      }
      case 'bi_suggest_chart':
        result = await this.suggestChart({ ...args, agentId: agent.id }, actor, ctx);
        break;
      case 'bi_suggest_dashboard':
        result = await this.suggestDashboard({ ...args, agentId: agent.id }, actor, ctx);
        break;
      case 'bi_insights':
        result = await this.insights({ ...args, agentId: agent.id }, actor, ctx);
        break;
      default:
        throw new BizError(`未知 MCP 工具：${name}`);
    }
    await this.audit.record({
      username: actor, action: 'ai.mcp_call', objectType: 'ai-agent', objectId: agent.id,
      detail: { tool: name },
    });
    return result;
  }

  private async assertEnabled(): Promise<BiAiSettings> {
    const cfg = await this.settings();
    if (!cfg.enabled) throw new BizError('AI 能力已在系统设置中停用');
    return cfg;
  }

  private async agentOf(agentId: unknown, action: Parameters<BiAiAgentService['assertAction']>[1]): Promise<BiAiAgent> {
    const agent = await this.agents.resolve(agentId ? String(agentId) : undefined);
    this.agents.assertAction(agent, action);
    return agent;
  }

  private clampAst(ast: BiQuery, maxRows: number): BiQuery {
    const limit = Math.min(maxRows, Math.max(1, Number(ast.limit) || 50));
    return { ...ast, limit, offset: Math.max(0, Number(ast.offset) || 0) };
  }

  private async runAst(ast: BiQuery, ctx: BiQueryContext, actor: string, agent: BiAiAgent) {
    return this.queries.run(ast, { ...ctx, actor: `ai:${agent.id}:${actor}` });
  }

  private async resolveAst(input: Record<string, any>, actor: string, ctx: BiQueryContext, agent: BiAiAgent) {
    if (input?.ast && typeof input.ast === 'object') {
      const ast = input.ast as BiQuery;
      this.agents.assertDataset(agent, String(ast.datasetId || ''));
      return { ast, datasetId: String(ast.datasetId || ''), columns: [] as Col[], parsed: undefined, queryId: '' };
    }
    if (input?.queryId) {
      const saved = await this.queries.getSaved(String(input.queryId));
      const ast = saved.ast as BiQuery;
      this.agents.assertDataset(agent, String(ast?.datasetId || ''));
      return { ast, datasetId: String(ast?.datasetId || ''), columns: [] as Col[], parsed: undefined, queryId: String(input.queryId) };
    }
    const parsed = await this.nl.parse(String(input?.question || ''), input?.datasetId, actor);
    if (!parsed.ast) throw new BizError('无法从问题中生成查询 AST，请在查询构建器中补全');
    this.agents.assertDataset(agent, parsed.datasetId);
    return { ast: parsed.ast, datasetId: parsed.datasetId, columns: [] as Col[], parsed, queryId: '' };
  }

  private async resolveColumns(
    input: Record<string, any>, actor: string, ctx: BiQueryContext, agent: BiAiAgent,
  ): Promise<{ datasetId: string; columns: Col[]; ast: BiQuery | null; queryId: string }> {
    let queryId = '';
    let ast: BiQuery | null = null;
    let datasetId = String(input?.datasetId || '');
    if (input?.queryId) {
      queryId = String(input.queryId);
      const saved = await this.queries.getSaved(queryId);
      ast = saved.ast as BiQuery;
      datasetId = String(ast?.datasetId || datasetId);
    } else if (!datasetId && input?.question) {
      const parsed = await this.nl.parse(String(input.question), undefined, actor);
      ast = parsed.ast;
      datasetId = parsed.datasetId;
    }
    if (!datasetId) throw new BizError('请选择数据集或提供 queryId');
    this.agents.assertDataset(agent, datasetId);
    let columns: Col[] = [];
    if (ast) {
      const cfg = await this.settings();
      const out = await this.runAst(this.clampAst(ast, Math.min(cfg.maxRows, 200)), ctx, actor, agent);
      columns = out.columns as Col[];
    } else {
      const ds = await this.datasets.get(datasetId);
      columns = (ds.fields || []).map((f) => ({ name: f.name, label: f.label, type: f.dataType, kind: f.kind }));
    }
    return { datasetId, columns, ast, queryId };
  }

  private chartTypeOf(question: string, yCount: number, hasTime: boolean): 'line' | 'bar' | 'pie' | 'table' | 'number' | 'pivot' {
    if (/明细|表格|列出/.test(question)) return 'table';
    if (/占比|构成|分布结构/.test(question)) return 'pie';
    if (/透视|交叉/.test(question)) return 'pivot';
    if (/单个|当前|是多少|总量/.test(question) && yCount === 1) return 'number';
    if (hasTime && /趋势|走势|变化|时间/.test(question)) return 'line';
    return 'bar';
  }

  private num(value: unknown): number {
    const v = Number(value);
    return Number.isFinite(v) ? v : 0;
  }

  private analyze(
    columns: Col[], rows: Record<string, unknown>[], needsBuilder: boolean, metricNames: string[] = [],
  ): BiAiInsight[] {
    const insights: BiAiInsight[] = [{
      kind: 'summary',
      title: '数据概览',
      detail: `共 ${rows.length} 行、${columns.length} 列${columns.length ? `（${columns.map((c) => c.label || c.name).slice(0, 5).join('、')}）` : ''}`,
      severity: 'info',
    }];
    if (!rows.length) {
      insights.push({ kind: 'suggestion', title: '无结果', detail: '当前条件没有数据，可放宽时间范围或筛选条件', severity: 'warn' });
      return insights;
    }
    const valueNumeric = (c: Col) => {
      const values = rows.slice(0, 50).map((r) => r[c.name]).filter((v) => v !== null && v !== undefined);
      return values.length > 0 && values.every((v) => Number.isFinite(Number(v)));
    };
    const preferred = metricNames
      .map((name) => columns.find((c) => c.name === name))
      .filter((c): c is Col => !!c);
    const typedNumeric = columns.filter((c) => NUM_RE.test(String(c.type || '')));
    const numericCols = preferred.length ? preferred : (typedNumeric.length ? typedNumeric : columns.filter(valueNumeric));
    if (!numericCols.length) {
      insights.push({ kind: 'suggestion', title: '缺少可统计指标', detail: '结果中没有数值列，建议在数据集里标记指标字段', severity: 'warn' });
    } else {
      const col = numericCols[0];
      const values = rows.map((r) => this.num(r[col.name]));
      const avg = values.reduce((s, v) => s + v, 0) / values.length;
      const max = Math.max(...values);
      const min = Math.min(...values);
      insights.push({
        kind: 'distribution',
        title: `${col.label || col.name} 区间`,
        detail: `最小 ${min.toFixed(2)}，最大 ${max.toFixed(2)}，平均 ${avg.toFixed(2)}`,
      });
      const std = Math.sqrt(values.reduce((s, v) => s + (v - avg) ** 2, 0) / values.length);
      const outliers = values.filter((v) => std > 0 && v > avg + 2 * std).length;
      if (outliers) {
        insights.push({
          kind: 'outlier', title: '疑似异常值', severity: 'warn',
          detail: `${col.label || col.name} 有 ${outliers} 个值超过均值两个标准差`,
        });
      }
      const timeCol = columns.find((c) => TIME_RE.test(`${c.name}${c.type || ''}`));
      if (timeCol && values.length > 1) {
        const delta = values[values.length - 1] - values[0];
        insights.push({
          kind: 'trend', title: `${col.label || col.name} 首尾变化`,
          detail: `${delta >= 0 ? '上升' : '下降'} ${Math.abs(delta).toFixed(2)}（首 ${values[0].toFixed(2)} → 末 ${values[values.length - 1].toFixed(2)}）`,
        });
      }
    }
    if (needsBuilder) {
      insights.push({ kind: 'suggestion', title: '建议人工确认', detail: '自然语言解析置信度不足，建议在查询构建器中核对维度的指标', severity: 'warn' });
    }
    return insights;
  }
}
