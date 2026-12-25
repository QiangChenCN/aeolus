import { BotFeedbackService, FEEDBACK_CANCEL, FEEDBACK_DISLIKE, FEEDBACK_LIKE } from './bot-feedback.service.js';

/**
 * 会话反馈仓库（对齐 LangBot 的 record_feedback / get_feedback_stats）。
 *
 * 覆盖三件事：赞/踩记录与统计、取消反馈删除记录、坏数据不污染统计。
 */
describe('会话反馈仓库', () => {
  let svc: BotFeedbackService;

  beforeEach(() => {
    // PG 未启用（isEnabled=false）→ 纯内存路径，行为与有 PG 时一致。
    svc = new BotFeedbackService({ isEnabled: false, query: async () => [] } as never);
  });

  it('记录赞与踩并统计', async () => {
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_LIKE, botId: 'b1', botName: '机器人' });
    await svc.record({ feedbackId: 'f2', feedbackType: FEEDBACK_DISLIKE, botId: 'b1', botName: '机器人' });
    await svc.record({ feedbackId: 'f3', feedbackType: FEEDBACK_LIKE, botId: 'b2', botName: '另一个' });

    const stats = await svc.stats();
    expect(stats.totalFeedback).toBe(3);
    expect(stats.totalLikes).toBe(2);
    expect(stats.totalDislikes).toBe(1);
    expect(stats.satisfactionRate).toBeCloseTo(2 / 3);
    expect(stats.byBot).toEqual([
      { botId: 'b1', botName: '机器人', likes: 1, dislikes: 1 },
      { botId: 'b2', botName: '另一个', likes: 1, dislikes: 0 },
    ]);
  });

  it('按机器人过滤统计', async () => {
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_LIKE, botId: 'b1' });
    await svc.record({ feedbackId: 'f2', feedbackType: FEEDBACK_LIKE, botId: 'b2' });
    const stats = await svc.stats({ botId: 'b1' });
    expect(stats.totalFeedback).toBe(1);
  });

  it('取消反馈会删除已有记录', async () => {
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_LIKE, botId: 'b1' });
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_CANCEL });
    const list = await svc.list();
    expect(list.total).toBe(0);
    expect(list.records).toEqual([]);
  });

  it('同一 feedback_id 重复上报按覆盖处理', async () => {
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_LIKE, botId: 'b1', botName: '机器人' });
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_DISLIKE });
    const list = await svc.list();
    expect(list.total).toBe(1);
    expect(list.records[0].feedback_type).toBe(FEEDBACK_DISLIKE);
    // 后一次没带归属信息时，保留已有归属（与 LangBot 的 coalesce 一致）
    expect(list.records[0].bot_name).toBe('机器人');
  });

  it('按会话取反馈（供会话分析）', async () => {
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_LIKE, sessionId: 'group_1' });
    await svc.record({ feedbackId: 'f2', feedbackType: FEEDBACK_LIKE, sessionId: 'group_2' });
    const inS1 = await svc.forSession('group_1');
    expect(inS1).toHaveLength(1);
    expect(inS1[0].feedback_id).toBe('f1');
  });

  it('非法反馈类型与空 id 不入库', async () => {
    expect(await svc.record({ feedbackId: '', feedbackType: FEEDBACK_LIKE })).toBeNull();
    expect(await svc.record({ feedbackId: 'f9', feedbackType: 9 })).toBeNull();
    const list = await svc.list();
    expect(list.total).toBe(0);
  });

  it('列表按时间倒序并支持分页', async () => {
    await svc.record({ feedbackId: 'f1', feedbackType: FEEDBACK_LIKE });
    await svc.record({ feedbackId: 'f2', feedbackType: FEEDBACK_LIKE });
    const page = await svc.list({ limit: 1, offset: 0 });
    expect(page.total).toBe(2);
    expect(page.records).toHaveLength(1);
  });
});
