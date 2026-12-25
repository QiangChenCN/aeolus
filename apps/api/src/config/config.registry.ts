/**
 * 配置注册表：后端所有「配置类」文件的唯一声明处（single source of truth）。
 *
 * 每类配置回答五个问题：叫什么 / 在哪 / 属于哪层 / 是否随代码回滚 / 是否按环境隔离。
 * 新增配置必须先在此登记，再决定读写入口——避免「配置散落各处、没人说得清在哪」。
 *
 * 四层语义（与 config 治理方案一致）：
 *  · code    版本控制、非敏感、跨环境共用；启动 schema 校验，随代码发布/回滚。
 *  · env     环境变量 / 部署注入；由 configuration.ts 的 Joi schema 校验。
 *  · secret  真实凭据；带外注入、不进 git、读取需脱敏，绝不参与代码回滚。
 *  · runtime 用户在 UI 运行时改写的活数据；本质是数据不是配置，不进 git。
 */
import type * as Joi from 'joi';
import { configSchemas } from './config.schema.js';

export type ConfigLayer = 'code' | 'env' | 'secret' | 'runtime';

export interface ConfigEntry {
  key: string;
  layer: ConfigLayer;
  /** 相对仓库根的文件路径（env 层为变量名，见 envKeys）。 */
  locator: string;
  versioned: boolean;
  envScoped: boolean;
  description: string;
  /** code 层的启动校验 schema。 */
  schema?: Joi.Schema;
}

const code = (
  key: string,
  file: string,
  description: string,
): ConfigEntry => ({
  key,
  layer: 'code',
  locator: `config/${file}`,
  versioned: true,
  envScoped: false,
  description,
  schema: configSchemas[file],
});

export const CONFIG_REGISTRY = {
  paths: code('paths', 'paths.json', '跨语言子目录路径契约'),
  assessmentRules: code('assessmentRules', 'assessment-rules.json', '考核/标达口径常量契约'),
  computeContract: code('computeContract', 'compute-contract.json', 'Python↔Nest 计算端点契约'),
  tierScoreCases: code('tierScoreCases', 'tier-score-cases.json', '服务质量打分跨语言夹具'),

  botCredentials: {
    key: 'botCredentials',
    layer: 'secret',
    locator: 'apps/api/config/bot_config.json',
    versioned: false,
    envScoped: false,
    description: '机器人凭据分组（含明文 secret，读取须脱敏）',
  } as ConfigEntry,
  minioCredentials: {
    key: 'minioCredentials',
    layer: 'secret',
    locator: 'apps/api/runtime/minio_config.json',
    versioned: false,
    envScoped: false,
    description: 'MinIO 连接凭据',
  } as ConfigEntry,
  qweatherCredentials: {
    key: 'qweatherCredentials',
    layer: 'secret',
    locator: 'apps/api/runtime/qweather_config.json',
    versioned: false,
    envScoped: false,
    description: '和风天气 UI 配置（含 key）',
  } as ConfigEntry,

  teams: {
    key: 'teams',
    layer: 'runtime',
    locator: 'apps/api/runtime/teams.json',
    versioned: false,
    envScoped: false,
    description: '站点/团队活数据（UI 维护）',
  } as ConfigEntry,
  standardGradeSettings: {
    key: 'standardGradeSettings',
    layer: 'runtime',
    locator: 'services/compute/dashboard/standard/standard_grade_settings.json',
    versioned: false,
    envScoped: false,
    description: '标准达成设置（UI 按站点/月份维护）',
  } as ConfigEntry,
  serviceQualityTargets: {
    key: 'serviceQualityTargets',
    layer: 'runtime',
    locator: 'apps/api/runtime/.service_quality_targets.json',
    versioned: false,
    envScoped: false,
    description: '服务质量目标（UI 按月份维护）',
  } as ConfigEntry,
  botManifest: {
    key: 'botManifest',
    layer: 'runtime',
    locator: 'apps/api/runtime/bot_manifest.json',
    versioned: false,
    envScoped: false,
    description: '机器人实例清单与每实例开关（UI 维护）',
  } as ConfigEntry,
} as const satisfies Record<string, ConfigEntry>;

/** 回归配置快照的活数据文件（按月份）；由 period_config.service.ts 以同目录写入。 */
export const SNAPSHOT_GLOBS = [
  'services/compute/analytics/core/period_config_*.json',
] as const;

export type ConfigKey = keyof typeof CONFIG_REGISTRY;

export function getEntry(key: ConfigKey): ConfigEntry {
  return CONFIG_REGISTRY[key];
}

/** 所有需启动 schema 校验的 code 层条目。 */
export function schemaEntries(): { locator: string; schema: Joi.Schema }[] {
  return Object.values(CONFIG_REGISTRY)
    .filter((e): e is ConfigEntry & { schema: Joi.Schema } => e.layer === 'code' && !!e.schema)
    .map((e) => ({ locator: e.locator, schema: e.schema }));
}

/** 按层筛选，便于权限/审计/快照脚本消费同一份声明。 */
export function entriesByLayer(layer: ConfigLayer): ConfigEntry[] {
  return Object.values(CONFIG_REGISTRY).filter((e) => e.layer === layer);
}
