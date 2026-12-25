import { Body, Controller, Delete, Get, Param, Post, Put, Query } from '@nestjs/common';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { BotConfigService } from './bot-config.service.js';
import { BotPipelineService } from './bot-pipeline.service.js';
import type { BotPipelineInput } from './bot-pipeline.service.js';
import { BotPipelineRunsService } from './bot-pipeline-runs.service.js';

/**
 * 独立流水线端点（对齐 LangBot /api/v1/pipelines 的 CRUD + copy）。
 *
 * 绑定不在流水线侧：机器人通过 event_bindings 里 target_type='pipeline' +
 * target_uuid 指向某条流水线（与上游一致）。因此这里只有流水线自身的管理，
 * 删除前检查是否有机器人仍绑定到它（对齐上游 require_processor_unbound）。
 */
@Controller('api/bot/pipelines')
export class BotPipelineController {
  constructor(
    private readonly pipelines: BotPipelineService,
    private readonly cfg: BotConfigService,
    private readonly runs: BotPipelineRunsService,
  ) {}

  /** 流水线列表。 */
  @RequirePerm('admin:bot')
  @Get()
  async list() {
    const rows = await this.pipelines.list();
    return { ok: true, pipelines: rows, total: rows.length };
  }

  /** 新建流水线。 */
  @RequirePerm('admin:bot')
  @Post()
  async create(@Body() body: BotPipelineInput) {
    try {
      const record = await this.pipelines.create({
        name: body?.name,
        description: body?.description,
        emoji: body?.emoji,
        config: body?.config,
        isDefault: body?.isDefault,
      });
      return { ok: true, pipeline: record };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /** 流水线详情。 */
  @RequirePerm('admin:bot')
  @Get(':id')
  async get(@Param('id') id: string) {
    const record = await this.pipelines.get(String(id));
    if (!record) return { ok: false, error: '流水线不存在' };
    return { ok: true, pipeline: record };
  }

  /** 更新流水线（name/description/emoji/config/isDefault）。 */
  @RequirePerm('admin:bot')
  @Put(':id')
  async update(@Param('id') id: string, @Body() body: BotPipelineInput) {
    try {
      const record = await this.pipelines.update(String(id), {
        name: body?.name,
        description: body?.description,
        emoji: body?.emoji,
        config: body?.config,
        isDefault: body?.isDefault,
      });
      if (!record) return { ok: false, error: '流水线不存在' };
      return { ok: true, pipeline: record };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  /**
   * 流水线运行日志（对齐 LangBot 的 PipelineMonitoringTab）：
   * 命中/投递/失败与耗时，按消息聚合，近 24h 数据来自现有监控库与路由 trace。
   */
  @RequirePerm('admin:bot')
  @Get(':id/runs')
  async runsLog(@Param('id') id: string, @Query('limit') limit?: string) {
    const pipeline = await this.pipelines.get(String(id));
    if (!pipeline) return { ok: false, error: '流水线不存在' };
    const view = await this.runs.view(pipeline.id, limit === undefined ? 50 : Number(limit));
    return { ok: true, pipelineId: pipeline.id, pipelineName: pipeline.name, ...view };
  }

  /** 复制流水线。 */
  @RequirePerm('admin:bot')
  @Post(':id/copy')
  async copy(@Param('id') id: string) {
    const record = await this.pipelines.copy(String(id));
    if (!record) return { ok: false, error: '流水线不存在' };
    return { ok: true, pipeline: record };
  }

  /** 删除流水线；仍被机器人绑定时拒绝（对齐 LangBot require_processor_unbound）。 */
  @RequirePerm('admin:bot')
  @Delete(':id')
  async remove(@Param('id') id: string) {
    const target = String(id);
    const boundBy = this.cfg.listBots().filter((b) =>
      (b.event_bindings || []).some((e) =>
        e.target_type === 'pipeline' && e.target_uuid === target));
    if (boundBy.length) {
      return {
        ok: false,
        error: `流水线仍被 ${boundBy.map((b) => b.name || b.id).join('、')} 绑定，请先解绑`,
      };
    }
    const removed = await this.pipelines.remove(target);
    if (!removed) return { ok: false, error: '流水线不存在' };
    return { ok: true };
  }
}
