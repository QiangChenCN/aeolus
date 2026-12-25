import { Injectable } from '@nestjs/common';
import type { BiFieldMeta, BiNlParseResponse, BiQuery, BiTimeWindow } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';
import { PgService } from '../../pg/pg.service.js';

interface DatasetRow {
  id: string;
  name: string;
}

interface FieldRow {
  name: string;
  label: string;
  kind: BiFieldMeta['kind'];
  data_type: string;
  agg: string | null;
  expr: string | null;
  format: string | null;
  sensitive: boolean;
  field_group: string | null;
}

/** 轻量 NL→语义层 AST：基于中文关键词与数据集字段元数据，低置信度交给查询构建器。 */
@Injectable()
export class BiNlService {
  constructor(private readonly pg: PgService) {}

  async parse(question: string, datasetId: string | undefined, username: string): Promise<BiNlParseResponse> {
    const text = String(question || '').trim();
    if (!text) throw new BizError('请输入自然语言问题');
    const dataset = await this.resolveDataset(datasetId);
    const fields = await this.fieldsOf(dataset);
    const explanation: string[] = [];
    const suggestions: string[] = [];
    let score = 0;

    const timeField = fields.find((f) => f.kind === 'time' || /date|time|日期|时间/.test(`${f.name}${f.label}`));
    const metricField = this.pick(fields, ['超时', '违规', '异常', '延迟'], 'metric')
      || fields.find((f) => f.kind === 'metric');
    const dimensionField = this.pick(fields, ['团队', '小组', '部门', '站点', '线路'], 'dimension')
      || fields.find((f) => f.kind === 'dimension');
    const window = this.parseTime(text, timeField?.name);

    if (timeField && window) {
      score += 1;
      explanation.push(`时间：${timeField.label || timeField.name} ${window.from?.slice(0, 10) || ''} ~ ${window.to?.slice(0, 10) || ''}`);
    } else suggestions.push('请明确时间范围，例如“上周”“本月”或“近 7 天”');

    if (metricField) {
      score += 1;
      explanation.push(`指标：${metricField.label || metricField.name}`);
    } else suggestions.push('请明确要统计的指标，例如“超时”“违规数”');

    if (dimensionField) {
      score += 1;
      explanation.push(`维度：${dimensionField.label || dimensionField.name}`);
    } else suggestions.push('请明确分组维度，例如“团队”“部门”');

    const direction = /最多|最高|最大|top/i.test(text) ? 'desc' : /最少|最低|最小/.test(text) ? 'asc' : null;
    if (direction) {
      score += 1;
      explanation.push(`排序：指标 ${direction === 'desc' ? '降序' : '升序'}`);
    } else suggestions.push('请明确排序方向，例如“最多”“最少”');

    const topMatch = text.match(/(?:前|top)\s*(\d+)/i);
    const limit = Math.min(100, Math.max(1, Number(topMatch?.[1]) || 10));
    score += 1;

    const confidence = Math.min(1, score / 5);
    const needsBuilder = !metricField || !dimensionField || !direction || confidence < 0.8;
    const ast: BiQuery | null = metricField ? {
      datasetId: dataset.id,
      dimensions: dimensionField ? [dimensionField.name] : [],
      metrics: [{
        field: metricField.name,
        agg: /int|float|numeric|decimal|double|bigint|real/i.test(String(metricField.dataType)) ? 'sum' : 'count',
        alias: 'metric_value',
      }],
      filters: [],
      ...(timeField && window ? { time: window } : {}),
      sort: direction ? [{ field: 'metric_value', direction }] : [],
      limit,
      offset: 0,
    } : null;

    await this.pg.query(
      `INSERT INTO bi_nl_query (username, question, dataset_id, ast, confidence, needs_builder)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6)`,
      [username, text, dataset.id, JSON.stringify(ast || {}), confidence, needsBuilder],
    );

    return {
      question: text, datasetId: dataset.id, ast, confidence,
      explanation, suggestions, needsBuilder,
    };
  }

  private async resolveDataset(datasetId?: string): Promise<DatasetRow> {
    if (datasetId) {
      const row = await this.pg.queryOne<DatasetRow>('SELECT id, name FROM bi_dataset WHERE id=$1', [datasetId]);
      if (!row) throw new BizError('数据集不存在');
      return row;
    }
    const row = await this.pg.queryOne<DatasetRow>(
      `SELECT id, name FROM bi_dataset WHERE status='active' ORDER BY created_at LIMIT 1`,
    );
    if (!row) throw new BizError('没有可用的活动数据集');
    return row;
  }

  private async fieldsOf(row: DatasetRow): Promise<BiFieldMeta[]> {
    const rows = await this.pg.query<FieldRow>(
      `SELECT name, label, kind, data_type, agg, expr, format, sensitive, field_group
         FROM bi_field WHERE dataset_id=$1 ORDER BY name`,
      [row.id],
    );
    return rows.map((f) => ({
      name: f.name, label: f.label, kind: f.kind, dataType: f.data_type,
      ...(f.agg ? { agg: f.agg as BiFieldMeta['agg'] } : {}),
      ...(f.expr ? { expr: f.expr } : {}),
      ...(f.format ? { format: f.format } : {}),
      sensitive: !!f.sensitive,
      ...(f.field_group ? { group: f.field_group } : {}),
    }));
  }

  private pick(fields: BiFieldMeta[], keywords: string[], kind: string): BiFieldMeta | undefined {
    return fields.find((f) => kind && f.kind === kind && keywords.some((k) =>
      `${f.label || ''}${f.name}`.toLowerCase().includes(k.toLowerCase())));
  }

  private parseTime(text: string, field?: string): BiTimeWindow | undefined {
    if (!field) return undefined;
    const now = new Date();
    const fmt = (d: Date) => {
      const pad = (v: number) => String(v).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
        + `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    };
    const startOfDay = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
    let from: Date | undefined;
    let to: Date | undefined;

    if (/上周/.test(text)) {
      const weekday = (now.getDay() + 6) % 7;
      from = startOfDay(now);
      from.setDate(from.getDate() - weekday - 7);
      to = new Date(from);
      to.setDate(to.getDate() + 6);
      to.setHours(23, 59, 59, 999);
    } else if (/近\s*(\d+)\s*天|最近\s*(\d+)\s*天/.test(text)) {
      const m = text.match(/近\s*(\d+)\s*天|最近\s*(\d+)\s*天/);
      const days = Number(m?.[1] || m?.[2] || 7);
      from = new Date(now.getTime() - days * 86400_000);
      to = now;
    } else if (/本月|这个月/.test(text)) {
      from = new Date(now.getFullYear(), now.getMonth(), 1);
      to = now;
    } else if (/今天|今日/.test(text)) {
      from = startOfDay(now);
      to = now;
    } else if (/昨天/.test(text)) {
      from = startOfDay(now); from.setDate(from.getDate() - 1);
      to = new Date(from); to.setHours(23, 59, 59, 999);
    } else {
      return undefined;
    }
    return {
      field,
      granularity: 'day',
      from: fmt(from),
      to: fmt(to),
    };
  }
}
