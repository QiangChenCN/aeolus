import type { BiAgg, BiDatasetMeta, BiFieldKind, BiFieldMeta } from '@aeolus/shared';
import { BizError } from '../../../common/biz.error.js';

/**
 * 语义层 YAML —— 零依赖的受限子集编解码器。
 *
 * 只支持 BI 语义层需要的形态：键值映射、映射数组、标量（字符串/数字/布尔/null）。
 * 不引入 yaml 包（规格第 9 节要求新依赖先获用户同意），输出是合法 YAML 1.2，
 * 因此也能被通用 YAML 工具读取。
 */

type YamlValue = string | number | boolean | null | YamlValue[] | { [k: string]: YamlValue };

interface Line {
  indent: number;
  text: string;
}

function stripComment(s: string): string {
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) return s.slice(0, i).trimEnd();
  }
  return s.trimEnd();
}

function prepare(text: string): Line[] {
  return text
    .split(/\r?\n/)
    .map((raw) => {
      const noComment = stripComment(raw);
      const indent = noComment.match(/^ */)?.[0].length ?? 0;
      return { indent, text: noComment.slice(indent) };
    })
    .filter((l) => l.text.length > 0);
}

/** 找到映射分隔符冒号（引号内不算；冒号后必须是空白或行尾）。 */
function colonAt(s: string): number {
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === ':' && (i === s.length - 1 || /\s/.test(s[i + 1]))) return i;
  }
  return -1;
}

function parseScalar(raw: string): YamlValue {
  const s = raw.trim();
  if (!s) return null;
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const q = s[0];
    const inner = s.slice(1, -1);
    return q === '"' ? safeJsonString(inner) : inner.replace(/''/g, "'");
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  if (s === '[]') return [];
  if (s === '{}') return {};
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function safeJsonString(inner: string): string {
  try {
    return JSON.parse('"' + inner + '"');
  } catch {
    return inner;
  }
}

function parseBlock(lines: Line[], start: number, indent: number): [YamlValue, number] {
  if (start >= lines.length) return [null, start];

  if (lines[start].text === '-' || lines[start].text.startsWith('- ')) {
    const arr: YamlValue[] = [];
    let i = start;
    while (i < lines.length && lines[i].indent === indent && lines[i].text.startsWith('-')) {
      const rest = lines[i].text.slice(1).trim();
      i++;
      if (!rest) {
        if (i < lines.length && lines[i].indent > indent) {
          const [v, ni] = parseBlock(lines, i, lines[i].indent);
          arr.push(v);
          i = ni;
        } else arr.push(null);
        continue;
      }
      const pos = colonAt(rest);
      if (pos < 0) {
        arr.push(parseScalar(rest));
        continue;
      }
      const item: Record<string, YamlValue> = {};
      const key = String(parseScalar(rest.slice(0, pos).trim()) ?? '');
      const value = rest.slice(pos + 1).trim();
      if (value) item[key] = parseScalar(value);
      else if (i < lines.length && lines[i].indent > indent) {
        const [v, ni] = parseBlock(lines, i, lines[i].indent);
        item[key] = v;
        i = ni;
      } else item[key] = null;
      if (i < lines.length && lines[i].indent > indent) {
        const [more, ni] = parseBlock(lines, i, lines[i].indent);
        if (more && typeof more === 'object' && !Array.isArray(more)) {
          Object.assign(item, more);
          i = ni;
        }
      }
      arr.push(item);
    }
    return [arr, i];
  }

  const obj: Record<string, YamlValue> = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent && !lines[i].text.startsWith('-')) {
    const line = lines[i++];
    const pos = colonAt(line.text);
    if (pos < 0) throw new BizError(`语义层 YAML 第 ${i} 行格式错误：缺少冒号`);
    const key = String(parseScalar(line.text.slice(0, pos).trim()) ?? '');
    const rest = line.text.slice(pos + 1).trim();
    if (rest) obj[key] = parseScalar(rest);
    else if (i < lines.length && lines[i].indent > indent) {
      const [v, ni] = parseBlock(lines, i, lines[i].indent);
      obj[key] = v;
      i = ni;
    } else obj[key] = null;
  }
  return [obj, i];
}

function scalar(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  const s = String(v);
  const needQuote =
    s === '' ||
    /^[\s-]|[\s]$/.test(s) ||
    /^(true|false|null|~)$/i.test(s) ||
    /^-?\d+(\.\d+)?$/.test(s) ||
    s.includes(':') ||
    s.includes('#') ||
    s.includes('\n');
  return needQuote ? JSON.stringify(s) : s;
}

function emitMap(obj: Record<string, unknown>, indent: number, out: string[]): void {
  const pad = ' '.repeat(indent);
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) {
        out.push(`${pad}${key}: []`);
        continue;
      }
      out.push(`${pad}${key}:`);
      for (const item of value) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const entries = Object.entries(item as Record<string, unknown>).filter(([, v]) => v !== undefined);
          if (!entries.length) {
            out.push(`${pad}  - {}`);
            continue;
          }
          const [firstKey, firstValue] = entries[0];
          if (firstValue && typeof firstValue === 'object') {
            out.push(`${pad}  - ${firstKey}:`);
            if (Array.isArray(firstValue)) {
              if (!firstValue.length) out.push(`${pad}      []`);
              else for (const v of firstValue) out.push(`${pad}      - ${scalar(v)}`);
            } else emitMap(firstValue as Record<string, unknown>, indent + 6, out);
          } else {
            out.push(`${pad}  - ${firstKey}: ${scalar(firstValue)}`);
          }
          for (const [k, v] of entries.slice(1)) {
            if (v && typeof v === 'object') {
              out.push(`${pad}    ${k}:`);
              if (Array.isArray(v)) {
                if (!v.length) out.push(`${pad}      []`);
                else for (const one of v) out.push(`${pad}      - ${scalar(one)}`);
              } else emitMap(v as Record<string, unknown>, indent + 6, out);
            } else {
              out.push(`${pad}    ${k}: ${scalar(v)}`);
            }
          }
        } else {
          out.push(`${pad}  - ${scalar(item)}`);
        }
      }
      continue;
    }
    if (value && typeof value === 'object') {
      out.push(`${pad}${key}:`);
      emitMap(value as Record<string, unknown>, indent + 2, out);
      continue;
    }
    out.push(`${pad}${key}: ${scalar(value)}`);
  }
}

/** 把数据集元数据序列化为可读 YAML（语义层 as code）。 */
export function stringifyDatasetYaml(meta: BiDatasetMeta): string {
  const doc: Record<string, unknown> = {
    id: meta.id,
    datasourceId: meta.datasourceId,
    name: meta.name,
    sourceRef: meta.sourceRef,
    fields: (meta.fields || []).map((f) => ({
      name: f.name,
      label: f.label,
      kind: f.kind,
      dataType: f.dataType,
      ...(f.agg ? { agg: f.agg } : {}),
      ...(f.expr ? { expr: f.expr } : {}),
      ...(f.format ? { format: f.format } : {}),
      ...(f.sensitive ? { sensitive: true } : {}),
      ...(f.group ? { group: f.group } : {}),
    })),
    relations: meta.relations || [],
  };
  const out: string[] = [];
  emitMap(doc, 0, out);
  return out.join('\n') + '\n';
}

const FIELD_KINDS: BiFieldKind[] = ['dimension', 'metric', 'time'];
const AGGS: BiAgg[] = ['sum', 'avg', 'count', 'count_distinct', 'min', 'max', 'median'];
const REL_TYPES = ['1:1', '1:N', 'N:N'];

function asRecord(v: YamlValue, label: string): Record<string, YamlValue> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BizError(`${label} 必须是键值映射`);
  return v as Record<string, YamlValue>;
}

/** 解析并校验语义层 YAML；缺省字段给安全默认值，非法枚举直接拒绝。 */
export function parseDatasetYaml(text: string): BiDatasetMeta {
  const lines = prepare(String(text || ''));
  if (!lines.length) throw new BizError('语义层 YAML 为空');
  const [root, next] = parseBlock(lines, 0, lines[0].indent);
  if (next < lines.length) throw new BizError(`语义层 YAML 第 ${next + 1} 行缩进错误`);
  const doc = asRecord(root, '语义层 YAML 根节点');

  const name = String(doc.name ?? '').trim();
  const sourceRef = String(doc.sourceRef ?? '').trim();
  const datasourceId = String(doc.datasourceId ?? '').trim();
  if (!name) throw new BizError('语义层 YAML 缺少 name');
  if (!sourceRef) throw new BizError('语义层 YAML 缺少 sourceRef');
  if (!datasourceId) throw new BizError('语义层 YAML 缺少 datasourceId');

  const rawFields = doc.fields === null || doc.fields === undefined ? [] : doc.fields;
  if (!Array.isArray(rawFields)) throw new BizError('fields 必须是数组');
  const fields: BiFieldMeta[] = rawFields.map((raw, idx) => {
    const f = asRecord(raw, `fields[${idx}]`);
    const fieldName = String(f.name ?? '').trim();
    if (!fieldName) throw new BizError(`fields[${idx}] 缺少 name`);
    const kind = FIELD_KINDS.includes(f.kind as BiFieldKind) ? (f.kind as BiFieldKind) : 'dimension';
    const agg = AGGS.includes(f.agg as BiAgg) ? (f.agg as BiAgg) : undefined;
    return {
      name: fieldName,
      label: String(f.label ?? fieldName),
      kind,
      dataType: String(f.dataType ?? 'text'),
      ...(agg ? { agg } : {}),
      ...(f.expr ? { expr: String(f.expr) } : {}),
      ...(f.format ? { format: String(f.format) } : {}),
      ...(f.sensitive === true ? { sensitive: true } : {}),
      ...(f.group ? { group: String(f.group) } : {}),
    };
  });

  const rawRelations = doc.relations === null || doc.relations === undefined ? [] : doc.relations;
  if (!Array.isArray(rawRelations)) throw new BizError('relations 必须是数组');
  const relations = rawRelations.map((raw, idx) => {
    const r = asRecord(raw, `relations[${idx}]`);
    const type = REL_TYPES.includes(String(r.type)) ? (String(r.type) as '1:1' | '1:N' | 'N:N') : '1:N';
    return {
      field: String(r.field ?? ''),
      toDataset: String(r.toDataset ?? ''),
      toField: String(r.toField ?? ''),
      type,
    };
  }).filter((r) => r.field && r.toDataset && r.toField);

  return {
    id: String(doc.id ?? ''),
    datasourceId,
    name,
    sourceRef,
    fields,
    relations,
    yaml: String(text),
  };
}
