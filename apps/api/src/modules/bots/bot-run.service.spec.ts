import { BotRunService } from './bot-run.service.js';

/**
 * 执行台账（对齐 LangBot 的 AgentRun + busy 判定）。
 *
 * 覆盖三件事：在途判定、结束后释放、重启后不残留假在途。
 */
describe('机器人执行台账', () => {
  let svc: BotRunService;

  beforeEach(() => {
    svc = new BotRunService({ isEnabled: false, query: async () => [] } as never);
  });

  it('开始执行后会话即为忙', async () => {
    expect(await svc.isBusy('group_1')).toBe(false);
    await svc.begin({ runId: 'r1', sessionId: 'group_1', botId: 'b1' });
    expect(await svc.isBusy('group_1')).toBe(true);
    expect((await svc.activeRuns('group_1')).map((r) => r.run_id)).toEqual(['r1']);
  });

  it('结束后不再忙', async () => {
    await svc.begin({ runId: 'r1', sessionId: 'group_1' });
    await svc.finish('r1', 'succeeded');
    expect(await svc.isBusy('group_1')).toBe(false);
  });

  it('不同会话互不影响', async () => {
    await svc.begin({ runId: 'r1', sessionId: 'group_1' });
    expect(await svc.isBusy('group_2')).toBe(false);
  });

  it('失败也释放会话', async () => {
    await svc.begin({ runId: 'r1', sessionId: 'group_1' });
    await svc.finish('r1', 'failed', 'boom');
    expect(await svc.isBusy('group_1')).toBe(false);
    const latest = await svc.latestFor('group_1');
    expect(latest?.status).toBe('failed');
    expect(latest?.status_reason).toBe('boom');
  });

  it('结束时补记承接的处理器', async () => {
    await svc.begin({ runId: 'r1', sessionId: 'group_1' });
    await svc.finish('r1', 'succeeded', '', 'bot-x');
    const latest = await svc.latestFor('group_1');
    expect(latest?.bot_id).toBe('bot-x');
  });

  it('最近一次执行按开始时间倒序', async () => {
    await svc.begin({ runId: 'r1', sessionId: 'group_1' });
    await svc.begin({ runId: 'r2', sessionId: 'group_1' });
    const latest = await svc.latestFor('group_1');
    expect(latest?.run_id).toBe('r2');
  });

  it('缺参数时不登记', async () => {
    expect(await svc.begin({ runId: '', sessionId: 'group_1' })).toBeNull();
    expect(await svc.begin({ runId: 'r1', sessionId: '' })).toBeNull();
    expect(await svc.isBusy('group_1')).toBe(false);
  });
});
