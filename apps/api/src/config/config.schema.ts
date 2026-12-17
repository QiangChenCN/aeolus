/**
 * 仓库根 config/*.json 的启动期 schema 校验（fail-fast）。
 *
 * 这些文件跨语言共享（NestJS + Python 计算侧），一旦结构损坏，旧行为是某个 loader
 * 悄悄返回 null / 回落默认值，故障在运行时才以「数据不对」的形式暴露。这里在进程
 * 启动时按 schema 强校验，坏文件直接拒绝启动，把问题挡在部署阶段。
 *
 * 设计取舍：
 *  - 只校验存在于 root/config 下的文件；缺失则跳过（兼容只带部分文件的临时根/测试夹具，
 *    也兼容尚未部署某文件的旧环境）。存在但内容非法 → 抛错。
 *  - 允许未知字段（.unknown(true)），避免与 Python 侧新增只读字段互相绊住。
 *  - 校验的是「结构形状」，不是业务取值域；业务取值仍由各领域服务负责。
 */
import * as fs from 'fs';
import * as path from 'path';
import * as Joi from 'joi';

const kv = Joi.object({ key: Joi.string().required(), name: Joi.string().required() })
  .unknown(true);

export const configSchemas: Record<string, Joi.Schema> = {
  'paths.json': Joi.object({
    repoRootEnv: Joi.string().required(),
    dirs: Joi.object({
      appsApiRuntime: Joi.string().required(),
      appsApiConfig: Joi.string().required(),
      appsWebDist: Joi.string().required(),
      computeStandard: Joi.string().required(),
      computeAnalyticsCore: Joi.string().required(),
      sharedCache: Joi.string().required(),
      computeHome: Joi.string().required(),
    }).unknown(true).required(),
  }).unknown(true),

  'assessment-rules.json': Joi.object({
    version: Joi.number().required(),
    metrics: Joi.array().items(
      kv.keys({ direction: Joi.string().valid('pos', 'neg').required() }),
    ).min(1).required(),
    dateTypes: Joi.array().items(kv).min(1).required(),
    weather: Joi.array().items(kv).min(1).required(),
    kinds: Joi.array().items(kv).min(1).required(),
    layering: Joi.array().items(kv).min(1).required(),
    defaultLayering: Joi.string().required(),
    weightSum: Joi.number().required(),
    weightSumTol: Joi.number().required(),
    gradeDefaults: Joi.object({
      levels: Joi.array().items(
        Joi.object({ level: Joi.number().required(), orders: Joi.number().required(), hours: Joi.number().required() }).unknown(true),
      ).min(1).required(),
      thresholdPct: Joi.number().required(),
      capPct: Joi.number().required(),
      carryMinHours: Joi.number().required(),
    }).unknown(true).required(),
    weatherGrades: Joi.array().items(Joi.number()).min(1).required(),
    weatherCmp: Joi.array().items(Joi.string()).min(1).required(),
    metricGrades: Joi.object().pattern(/.*/, Joi.array().items(Joi.number())).required(),
    weatherKeys: Joi.array().items(Joi.string()).min(1).required(),
  }).unknown(true),

  'compute-contract.json': Joi.object({
    version: Joi.number().required(),
    pythonGetRoutes: Joi.array().items(Joi.string()).min(1).required(),
    pythonPostRoutes: Joi.array().items(Joi.string()).required(),
    pythonExplicitCompute: Joi.array().items(Joi.string()).required(),
    nestProxyNamespaces: Joi.array().items(Joi.string()).min(1).required(),
  }).unknown(true),

  'tier-score-cases.json': Joi.object({
    version: Joi.number().required(),
    cases: Joi.array().items(
      Joi.object({
        name: Joi.string().required(),
        direction: Joi.string().valid('pos', 'neg').required(),
        // 夹具刻意含非数值用例（non_numeric_value_not_scored），验证其 expected=null。
        value: Joi.alternatives().try(Joi.number(), Joi.string()).required(),
        cell: Joi.object({ t0: Joi.number(), t60: Joi.number(), t100: Joi.number() })
          .unknown(true).required(),
        tier_scores: Joi.array().items(
          Joi.object({ key: Joi.string().required(), score: Joi.number().required() }),
        ).required(),
        expected: Joi.number().allow(null).required(),
      }).unknown(true),
    ).min(1).required(),
  }).unknown(true),
};

/**
 * 校验给定条目中所有已存在的文件；缺失跳过，存在但非法则 fail-fast。
 * 条目由 config.registry.ts 的 schemaEntries() 提供——注册表是「有哪些配置」的唯一声明处。
 */
export function validateConfigFiles(
  root: string,
  entries: { locator: string; schema: Joi.Schema }[],
): string[] {
  const validated: string[] = [];
  for (const { locator, schema } of entries) {
    const abs = path.join(root, locator);
    if (!fs.existsSync(abs)) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(abs, 'utf-8'));
    } catch {
      throw new Error(`[config] ${locator} 不是合法 JSON，启动中止`);
    }
    const { error } = schema.validate(raw, { abortEarly: false });
    if (error) {
      throw new Error(`[config] ${locator} 结构校验失败：${error.message}`);
    }
    validated.push(locator);
  }
  return validated;
}

/** 兼容按 config/*.json 文件名校验的调用方（如单测）：从 configSchemas 派生条目。 */
export function validateRootConfigs(root: string): string[] {
  return validateConfigFiles(
    root,
    Object.entries(configSchemas).map(([file, schema]) => ({
      locator: `config/${file}`,
      schema,
    })),
  );
}
