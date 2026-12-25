import { BotEventStoreService } from './bot-event-store.service.js';

/**
 * bot_event_log PG 存储：对齐 LangBot event_log 的最小等价物。
 * 验证 upsert 去重、24h 窗口聚合、分类过滤，以及无 PG 时的静默降级。
 */
describe('BotEventStoreService 事件日志持久化', () => {
  let pg: {
    isEnabled: boolean;
    query: jest.Mock;
  };
  let svc: BotEventStoreService;

  beforeEach(() => {
    pg = { isEnabled: true, query: jest.fn().mockResolvedValue([]) };
    svc = new BotEventStoreService(pg as never);
  });

  it('onModuleInit 建表与索引；无 PG 时跳过建表', async () => {
    await svc.onModuleInit();
    const sql = pg.query.mock.calls.map((c) => c[0]).join('\n');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS bot_event_log');
    expect(sql).toContain('msg_id');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_bot_event_log_bot_ts');

    pg.isEnabled = false;
    pg.query.mockClear();
    await svc.onModuleInit();
    expect(pg.query).not.toHaveBeenCalled();
  });

  it('record 用 msg_id 主键 upsert，后写覆盖分类', async () => {
    await svc.record({ msgId: 'm1', botId: 'bot-1', bindingId: 'r1', category: 'plugin', ts: 100 });
    const [sql, params] = pg.query.mock.calls[0];
    expect(sql).toContain('INSERT INTO bot_event_log');
    expect(sql).toContain('ON CONFLICT (msg_id) DO UPDATE');
    expect(sql).toContain('category=EXCLUDED.category');
    expect(params).toEqual(['m1', 'bot-1', 'r1', 'plugin', 100]);
  });

  it('record 缺关键字段或无 PG 时不写库', async () => {
    await svc.record({ msgId: '', botId: 'b', bindingId: 'r', category: 'ai' });
    await svc.record({ msgId: 'm', botId: 'b', bindingId: '', category: 'ai' });
    expect(pg.query).not.toHaveBeenCalled();

    pg.isEnabled = false;
    await svc.record({ msgId: 'm', botId: 'b', bindingId: 'r', category: 'ai' });
    expect(pg.query).not.toHaveBeenCalled();
  });

  it('countsByBinding 按 binding 聚合四类，按真实 ts 取滚动 24h 窗口', async () => {
    const now = 1_700_000_000_000;
    pg.query.mockResolvedValueOnce([
      { binding_id: 'r1', category: 'ai', n: '3' },
      { binding_id: 'r1', category: 'policy', n: '1' },
      { binding_id: 'r2', category: 'command', n: '2' },
      { binding_id: 'r1', category: 'bogus', n: '9' }, // 非法分类丢弃
    ]);
    const counts = await svc.countsByBinding('bot-1', now);
    expect(counts.r1).toEqual({ ai: 3, command: 0, plugin: 0, policy: 1 });
    expect(counts.r2).toEqual({ ai: 0, command: 2, plugin: 0, policy: 0 });
    expect(counts.r1).not.toHaveProperty('bogus');

    const [sql, params] = pg.query.mock.calls[0];
    expect(sql).toContain('WHERE bot_id = $1 AND ts >= $2 AND ts <= $3');
    expect(params).toEqual(['bot-1', now - 24 * 3600 * 1000, now]);
  });

  it('读库失败时返回空对象（由内存桶兜底）', async () => {
    pg.query.mockRejectedValueOnce(new Error('PG down'));
    await expect(svc.countsByBinding('bot-1')).resolves.toEqual({});
  });

  it('无 PG 时 countsByBinding 返回空对象', async () => {
    pg.isEnabled = false;
    await expect(svc.countsByBinding('bot-1')).resolves.toEqual({});
    expect(pg.query).not.toHaveBeenCalled();
  });

  it('写库失败不抛出（fire-and-forget 不打断消息处理）', async () => {
    pg.query.mockRejectedValueOnce(new Error('PG down'));
    await expect(svc.record({ msgId: 'm', botId: 'b', bindingId: 'r', category: 'ai' })).resolves.toBeUndefined();
  });
});
