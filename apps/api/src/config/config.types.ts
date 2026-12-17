/**
 * code 层配置的 TypeScript 值类型（与 config/*.json 结构对齐）。
 * 供 config.repository 的 readConfig(key) 推断返回类型，避免业务侧再写 `as any`。
 * 结构变更时与 config.schema.ts 的 Joi schema 同步更新（两者共同描述同一份数据）。
 */
export interface PathsConfig {
  repoRootEnv: string;
  note?: string;
  dirs: Record<string, string>;
}

export interface KeyName {
  key: string;
  name: string;
}

export interface AssessmentRulesConfig {
  version: number;
  metrics: (KeyName & { direction: 'pos' | 'neg'; unit?: string })[];
  dateTypes: KeyName[];
  weather: KeyName[];
  kinds: KeyName[];
  layering: KeyName[];
  defaultLayering: string;
  weightSum: number;
  weightSumTol: number;
  gradeDefaults: {
    levels: { level: number; orders: number; hours: number }[];
    thresholdPct: number;
    capPct: number;
    carryMinHours: number;
  };
  weatherGrades: number[];
  weatherCmp: string[];
  metricGrades: Record<string, number[]>;
  weatherKeys: string[];
}

export interface ComputeContractConfig {
  version: number;
  pythonGetRoutes: string[];
  pythonPostRoutes: string[];
  pythonExplicitCompute: string[];
  nestProxyNamespaces: string[];
}

export interface TierScoreCase {
  name: string;
  direction: 'pos' | 'neg';
  value: number | string;
  cell: { t0: number; t60: number; t100: number } & Record<string, number>;
  tier_scores: { key: string; score: number }[];
  expected: number | null;
}

export interface TierScoreCasesConfig {
  version: number;
  cases: TierScoreCase[];
}

/** ConfigKey → 值类型映射；仅 code 层登记（secret/runtime 走各自专用服务，不在此暴露）。 */
export interface CodeConfigValueMap {
  paths: PathsConfig;
  assessmentRules: AssessmentRulesConfig;
  computeContract: ComputeContractConfig;
  tierScoreCases: TierScoreCasesConfig;
}

export type CodeConfigKey = keyof CodeConfigValueMap;
