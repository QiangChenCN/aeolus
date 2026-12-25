import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { BotFeedbackService } from './bot-feedback.service.js';

/**
 * 会话反馈端点（对齐 LangBot 的 monitoring.feedback.list / .stats）。
 *
 * 反馈的写入有两个来源：
 *  1. 平台交互回调（钉钉互动卡片按钮）→ 网关内部落库，用户无需操作；
 *  2. POST /api/bot/feedback → 外部系统（推送 webhook、其他渠道）上报。
 *
 * 两者都走同一个 BotFeedbackService，故不会产生两套口径。
 */
@Controller('api/bot/feedback')
export class BotFeedbackController {
  constructor(private readonly feedback: BotFeedbackService) {}

  /** 反馈列表（按机器人 / 会话过滤）。 */
  @RequirePerm('admin:bot')
  @Get()
  async list(
    @Query('botId') botId?: string,
    @Query('sessionId') sessionId?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    const r = await this.feedback.list({
      botId: botId || undefined,
      sessionId: sessionId || undefined,
      limit: limit ? Number(limit) : undefined,
      offset: offset ? Number(offset) : undefined,
    });
    return { ok: true, feedback: r.records, total_count: r.total };
  }

  /** 反馈统计（总数 / 赞 / 踩 / 满意度 / 按机器人分组）。 */
  @RequirePerm('admin:bot')
  @Get('stats')
  async stats(@Query('botId') botId?: string) {
    return { ok: true, stats: await this.feedback.stats({ botId: botId || undefined }) };
  }

  /**
   * 上报一条反馈（外部来源）。
   *
   * feedback_type：1=赞 2=踩 3=取消（取消会删除同 feedback_id 的已有记录）。
   */
  @RequirePerm('admin:bot')
  @Post()
  async record(
    @Body()
    body: {
      feedback_id?: string;
      feedbackId?: string;
      feedback_type?: number;
      feedbackType?: number;
      feedback_content?: string;
      feedbackContent?: string;
      inaccurate_reasons?: string[];
      inaccurateReasons?: string[];
      bot_id?: string;
      botId?: string;
      bot_name?: string;
      botName?: string;
      pipeline_id?: string;
      pipelineId?: string;
      pipeline_name?: string;
      pipelineName?: string;
      session_id?: string;
      sessionId?: string;
      message_id?: string;
      messageId?: string;
      stream_id?: string;
      streamId?: string;
      user_id?: string;
      userId?: string;
      platform?: string;
    },
  ) {
    const feedbackId = String(body?.feedback_id || body?.feedbackId || '').trim();
    const feedbackType = Number(body?.feedback_type ?? body?.feedbackType);
    if (!feedbackId) return { ok: false, error: '缺少 feedback_id' };
    if (![1, 2, 3].includes(feedbackType)) {
      return { ok: false, error: 'feedback_type 只能是 1(赞) / 2(踩) / 3(取消)' };
    }
    const id = await this.feedback.record({
      feedbackId,
      feedbackType,
      feedbackContent: body?.feedback_content ?? body?.feedbackContent ?? null,
      inaccurateReasons: body?.inaccurate_reasons ?? body?.inaccurateReasons ?? null,
      botId: body?.bot_id ?? body?.botId,
      botName: body?.bot_name ?? body?.botName,
      pipelineId: body?.pipeline_id ?? body?.pipelineId,
      pipelineName: body?.pipeline_name ?? body?.pipelineName,
      sessionId: body?.session_id ?? body?.sessionId,
      messageId: body?.message_id ?? body?.messageId,
      streamId: body?.stream_id ?? body?.streamId,
      userId: body?.user_id ?? body?.userId,
      platform: body?.platform,
    });
    return { ok: true, id };
  }
}
