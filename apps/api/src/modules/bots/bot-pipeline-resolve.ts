import { type EventBinding } from './bot-console.types.js';
import { normalizePipelineConfig, type PipelineConfig } from './bot-pipeline-config.js';
import { type BotPipelineService } from './bot-pipeline.service.js';

/**
 * 解析一条命中路由的「生效流水线配置」（对齐 LangBot：路由指向流水线即用其配置）。
 *
 *  - target_type='pipeline' 且能查到流水线 → 用该流水线的 config（实时，不需要重存机器人）；
 *  - 其余（processor 目标 / 查不到流水线）→ 沿用 bot 定义上的 pipeline_config（既有行为）。
 *
 * 会话作用域中间件与分发中间件都走这里，保证「算会话 id / 阶段开关」与
 * 「按编排表分发处理器」用的是同一份配置。
 */
export async function resolvePipelineConfig(
  binding: EventBinding | null | undefined,
  botPipelineConfig: unknown,
  pipelines?: BotPipelineService | null,
): Promise<{ config: PipelineConfig; fromPipeline: boolean }> {
  if (binding?.target_type === 'pipeline' && binding.target_uuid && pipelines) {
    const pipeline = await pipelines.get(binding.target_uuid);
    if (pipeline) {
      return { config: normalizePipelineConfig(pipeline.config), fromPipeline: true };
    }
  }
  return { config: normalizePipelineConfig(botPipelineConfig), fromPipeline: false };
}

/**
 * 生效配置里参与分发的处理器 id（已归一：仅启用的、按 order 排好）。
 *
 * pipeline 目标用它替代「target_uuid 当处理器 id」：流水线绑定的是一条独立实体，
 * 具体跑哪些处理器、按什么顺序，都由该实体的 config.processors 决定。
 */
export function processorIdsOf(config: PipelineConfig): string[] {
  return (config.processors || [])
    .filter((p) => p.enabled)
    .map((p) => p.id);
}
