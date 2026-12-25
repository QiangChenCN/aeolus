import { BotToolCallService } from './bot-tool-call.service.js';

/**
 * 工具调用记录的落库与统计。
 *
 * 这是会话监控页「工具调用」卡片的唯一数据来源：
 * 没有它，卡片只能空着——所以这里既验证内存路径，也验证 PG 落库路径。
 */
describe('BotToolCallService 工具调用记录', () => {
  it('记录后能按会话查到，并带上归属与耗时', async () => {
    const svc = new BotToolCallService({ isEnabled: false, query: async () => [] } as never);
    const id = await svc.record({
      toolName: 'knowledge_search',
      toolSource: 'knowledge',
      durationMs: 120,
      status: 'success',
      botId: 'bot-1',
      botName: '测试机器人',
      pipelineId: 'p1',
      pipelineName: '默认流水线',
      sessionId: 'group_g1',
      messageId: 'm1',
      args: { query: '运力', topK: 3 },
      result: { hits: 2 },
    });
    expect(id).toBeTruthy();

    const { records, total } = await svc.list({ sessionId: 'group_g1' });
    expect(total).toBe(1);
    expect(records[0].tool_name).toBe('knowledge_search');
    expect(records[0].tool_source).toBe('knowledge');
    expect(records[0].duration).toBe(120);
    expect(records[0].status).toBe('success');
    expect(records[0].bot_id).toBe('bot-1');
    expect(records[0].session_id).toBe('group_g1');
    expect(records[0].arguments).toContain('运力');
    expect(records[0].result).toContain('hits');
  });

  it('按机器人与会话分别过滤，互不串号', async () => {
    const svc = new BotToolCallService({ isEnabled: false, query: async () => [] } as never);
    await svc.record({ toolName: 'a', toolSource: 'plugin', sessionId: 's1', botId: 'b1' });
    await svc.record({ toolName: 'b', toolSource: 'plugin', sessionId: 's2', botId: 'b2' });

    expect((await svc.list({ sessionId: 's1' })).total).toBe(1);
    expect((await svc.list({ botId: 'b2' })).total).toBe(1);
    expect((await svc.list({ botId: 'b1', sessionId: 's2' })).total).toBe(0);
  });

  it('统计口径：总数 / 成功 / 失败 / 总耗时 / 平均耗时', async () => {
    const svc = new BotToolCallService({ isEnabled: false, query: async () => [] } as never);
    await svc.record({ toolName: 'a', toolSource: 'plugin', durationMs: 100, status: 'success' });
    await svc.record({ toolName: 'b', toolSource: 'plugin', durationMs: 300, status: 'success' });
    await svc.record({ toolName: 'c', toolSource: 'plugin', durationMs: 100, status: 'error' });

    const stats = await svc.stats();
    expect(stats.total_calls).toBe(3);
    expect(stats.success_calls).toBe(2);
    expect(stats.error_calls).toBe(1);
    expect(stats.total_duration_ms).toBe(500);
    expect(stats.average_duration_ms).toBe(167);
  });

  it('会话工具调用按时间正序返回（监控页时间线用）', async () => {
    const svc = new BotToolCallService({ isEnabled: false, query: async () => [] } as never);
    await svc.record({ toolName: 'first', toolSource: 'plugin', sessionId: 's1' });
    await svc.record({ toolName: 'second', toolSource: 'plugin', sessionId: 's1' });
    const rows = await svc.forSession('s1');
    expect(rows.map((r) => r.tool_name)).toEqual(['first', 'second']);
  });

  it('PG 启用时写库；写库失败不影响内存记录', async () => {
    const queries: string[] = [];
    const pg = {
      isEnabled: true,
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('INSERT')) throw new Error('pg down');
        return [];
      },
    };
    const svc = new BotToolCallService(pg as never);
    await svc.onModuleInit();
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS bot_tool_call'))).toBe(true);

    const id = await svc.record({ toolName: 'a', toolSource: 'plugin', sessionId: 's1' });
    expect(id).toBeTruthy();
    expect(queries.some((q) => q.includes('INSERT INTO bot_tool_call'))).toBe(true);
    // PG 写失败时内存里仍有记录（列表读内存兜底）
    expect((await svc.list({ sessionId: 's1' })).total).toBe(1);
  });

  it('没有工具名时拒绝记录（不产生无意义行）', async () => {
    const svc = new BotToolCallService({ isEnabled: false, query: async () => [] } as never);
    expect(await svc.record({ toolName: '  ', toolSource: 'plugin' })).toBeNull();
    expect((await svc.list()).total).toBe(0);
  });
});
