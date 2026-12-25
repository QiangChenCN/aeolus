/**
 * 跨语言业务规则契约（NestJS 侧读取器）。
 *
 * 与 services/compute/analytics/core/assessment_rules.py 共用同一份数据源：
 * `<repo>/config/assessment-rules.json`。该文件与 config/paths.json 同款机制，
 * 随仓库根 config/ 目录一起部署，两端都从仓库根读取，杜绝各自硬编码导致漂移。
 */
import * as fs from 'fs';
import * as path from 'path';
import { ROOT } from './paths.js';

export interface MetricDef {
  key: string;
  name: string;
  direction: 'pos' | 'neg';
  unit: string;
}
export interface KeyNameDef {
  key: string;
  name: string;
}
export interface GradeLevelDef {
  level: number;
  orders: number;
  hours: number;
}

interface RulesFile {
  version: number;
  metrics: MetricDef[];
  dateTypes: KeyNameDef[];
  weather: KeyNameDef[];
  kinds: KeyNameDef[];
  layering: KeyNameDef[];
  defaultLayering: string;
  weightSum: number;
  weightSumTol: number;
  gradeDefaults: {
    levels: GradeLevelDef[];
    thresholdPct: number;
    capPct: number;
    carryMinHours: number;
  };
  weatherGrades: number[];
  weatherCmp: string[];
  metricGrades: Record<string, number[]>;
  weatherKeys: string[];
}

const RULES_PATH = path.join(ROOT, 'config', 'assessment-rules.json');
const RULES: RulesFile = JSON.parse(fs.readFileSync(RULES_PATH, 'utf-8')) as RulesFile;

/** 考核项 / 日期类型 / 天气 三维口径（实时看板计算得分的目标来源）。 */
export const RT_METRICS = RULES.metrics;
export const RT_DATE_TYPES = RULES.dateTypes;
export const RT_WEATHER = RULES.weather;
/** 服务质量考核项计分方式。 */
export const SQ_KINDS = RULES.kinds;
export const SQ_KIND_KEYS = new Set<string>(SQ_KINDS.map((k) => k.key));
/** 考核项分层粒度。 */
export const SQ_LAYERING = RULES.layering;
export const SQ_LAYERING_KEYS = new Set<string>(SQ_LAYERING.map((x) => x.key));
export const SQ_WEIGHT_SUM = RULES.weightSum;
export const SQ_WEIGHT_SUM_TOL = RULES.weightSumTol;

/** 标准达成设置默认模板。 */
export const SG_DEFAULT_LEVELS = RULES.gradeDefaults.levels;
export const SG_DEFAULT_THRESHOLD = RULES.gradeDefaults.thresholdPct;
export const SG_DEFAULT_CAP = RULES.gradeDefaults.capPct;
export const SG_DEFAULT_CARRY_HOURS = RULES.gradeDefaults.carryMinHours;

export const WEATHER_GRADES = RULES.weatherGrades;
export const WEATHER_CMP = RULES.weatherCmp;
export const METRIC_GRADES = RULES.metricGrades;
export const WEATHER_KEYS = RULES.weatherKeys;
export const DEFAULT_LAYERING = RULES.defaultLayering;
