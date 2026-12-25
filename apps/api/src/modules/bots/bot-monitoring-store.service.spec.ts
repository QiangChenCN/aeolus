import { BotMonitoringStoreService } from './bot-monitoring-store.service.js';
import { BotSessionService } from './bot-policy.js';
import { extractUsage } from './bot-llm.service.js';

/**
 * 会话监控持久化（对齐 LangBot 的 monitoring_sessions / messages / llm_calls / errors）。
 *
 * 重点是「重启后还在」：PG 写进去的会话与消息，换一个进程（新实例）也读得到；
 * PG 写失败时内存仍要有记录——观测数据不能凭空消失。
 */
describe('BotMonitoringStoreService 会话监控持久化', () => {
  const noPg = () => ({ isEnabled: false, query: async () => [] } as never);

  /* ── 会话 ─────────────────────────────────────────────── */

  it('写入的会话能按 bot / 会话 / 活跃状态查回来', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    await svc.upsertSession({
      botId: 'bot-1',
      sessionId: 'group_g1',
      botName: '机器人一',
      platform: 'dingtalk',
      userId: 'u1',
      userName: '张三',
      messageCount: 3,
    });

    const rows = await svc.listSessions({});
    expect(rows).toHaveLength(1);
    expect(rows[0].session_id).toBe('group_g1');
    expect(rows[0].bot_id).toBe('bot-1');
    expect(rows[0].bot_name).toBe('机器人一');
    expect(rows[0].message_count).toBe(3);
    expect(rows[0].user_name).toBe('张三');
    expect(rows[0].is_active).toBe(true);

    expect(await svc.listSessions({ botId: 'bot-2' })).toHaveLength(0);
    expect(await svc.listSessions({ userQuery: '李四' })).toHaveLength(0);
    expect(await svc.listSessions({ userQuery: '张' })).toHaveLength(1);
  });

  it('同一会话重复写入按 bot_id + session_id 覆盖，不新增行', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    await svc.upsertSession({ botId: 'bot-1', sessionId: 's1', messageCount: 1 });
    await svc.upsertSession({ botId: 'bot-1', sessionId: 's1', messageCount: 5 });
    const rows = await svc.listSessions({});
    expect(rows).toHaveLength(1);
    expect(rows[0].message_count).toBe(5);
  });

  it('超过 5 分钟没有活动的会话不再算活跃', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    const old = Date.now() - 10 * 60_000;
    await svc.upsertSession({ botId: 'bot-1', sessionId: 's1', lastActivity: old });
    const rows = await svc.listSessions({});
    expect(rows[0].is_active).toBe(false);
    expect(await svc.listSessions({ isActive: false })).toHaveLength(1);
    expect(await svc.listSessions({ isActive: true })).toHaveLength(0);
  });

  /* ── 消息 ─────────────────────────────────────────────── */

  it('消息按会话返回且按时间正序', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    await svc.insertMessage({
      id: 'm2', timestamp: 2000, sessionId: 's1', messageContent: '第二条', role: 'assistant', status: 'success',
    });
    await svc.insertMessage({
      id: 'm1', timestamp: 1000, sessionId: 's1', messageContent: '第一条', role: 'user', status: 'received',
    });
    await svc.insertMessage({
      id: 'm3', timestamp: 3000, sessionId: 's2', messageContent: '别的会话', role: 'user',
    });

    const rows = await svc.listMessages({ sessionId: 's1' });
    expect(rows.map((r) => r.id)).toEqual(['m1', 'm2']);
    expect(rows[0].message_content).toBe('第一条');
    expect(rows[0].role).toBe('user');
  });

  it('消息按 bot 过滤，互不串号', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    await svc.insertMessage({ id: 'm1', sessionId: 's1', botId: 'b1', messageContent: 'x' });
    await svc.insertMessage({ id: 'm2', sessionId: 's1', botId: 'b2', messageContent: 'y' });
    const rows = await svc.listMessages({ sessionId: 's1', botId: 'b2' });
    expect(rows.map((r) => r.id)).toEqual(['m2']);
  });

  /* ── 模型调用 ─────────────────────────────────────────── */

  it('模型调用记录带上真实 token 与耗时', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    const id = await svc.insertLlmCall({
      modelName: 'gpt-x',
      inputTokens: 120,
      outputTokens: 45,
      totalTokens: 165,
      durationMs: 800,
      status: 'success',
      sessionId: 's1',
      botId: 'bot-1',
    });
    expect(id).toBeTruthy();

    const rows = await svc.listLlmCalls({ sessionId: 's1' });
    expect(rows).toHaveLength(1);
    expect(rows[0].model_name).toBe('gpt-x');
    expect(rows[0].input_tokens).toBe(120);
    expect(rows[0].output_tokens).toBe(45);
    expect(rows[0].total_tokens).toBe(165);
    expect(rows[0].duration).toBe(800);
    expect(rows[0].status).toBe('success');
  });

  it('没给总 token 时按输入 + 输出补齐', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    await svc.insertLlmCall({ modelName: 'm', inputTokens: 10, outputTokens: 5 });
    const rows = await svc.listLlmCalls({});
    expect(rows[0].total_tokens).toBe(15);
  });

  it('没有模型名时拒绝记录（不产生无意义行）', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    expect(await svc.insertLlmCall({ modelName: '  ' })).toBeNull();
    expect(await svc.listLlmCalls({})).toHaveLength(0);
  });

  /* ── 错误 ─────────────────────────────────────────────── */

  it('错误记录带类型、消息与会话归属', async () => {
    const svc = new BotMonitoringStoreService(noPg());
    const id = await svc.insertError({
      errorType: 'llm-error',
      errorMessage: '模型请求失败 HTTP 500',
      sessionId: 's1',
      botId: 'bot-1',
      stackTrace: 'Error: boom',
    });
    expect(id).toBeTruthy();

    const rows = await svc.listErrors({ sessionId: 's1' });
    expect(rows).toHaveLength(1);
    expect(rows[0].error_type).toBe('llm-error');
    expect(rows[0].error_message).toContain('HTTP 500');
    expect(rows[0].bot_id).toBe('bot-1');
    expect(rows[0].stack_trace).toBe('Error: boom');
  });

  /* ── PG 路径 ──────────────────────────────────────────── */

  it('PG 启用时建四张表并写库；写库失败内存仍有记录', async () => {
    const queries: string[] = [];
    const pg = {
      isEnabled: true,
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('INSERT')) throw new Error('pg down');
        return [];
      },
    };
    const svc = new BotMonitoringStoreService(pg as never);
    await svc.onModuleInit();
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS bot_session'))).toBe(true);
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS bot_message'))).toBe(true);
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS bot_llm_call'))).toBe(true);
    expect(queries.some((q) => q.includes('CREATE TABLE IF NOT EXISTS bot_error'))).toBe(true);

    await svc.upsertSession({ botId: 'b', sessionId: 's1' });
    await svc.insertMessage({ id: 'm1', sessionId: 's1', messageContent: 'x' });
    await svc.insertLlmCall({ modelName: 'm' });
    await svc.insertError({ errorType: 'error', errorMessage: 'boom' });

    expect(queries.some((q) => q.includes('INSERT INTO bot_session'))).toBe(true);
    expect(queries.some((q) => q.includes('INSERT INTO bot_message'))).toBe(true);
    expect(queries.some((q) => q.includes('INSERT INTO bot_llm_call'))).toBe(true);
    expect(queries.some((q) => q.includes('INSERT INTO bot_error'))).toBe(true);

    // PG 写失败：内存里仍然查得到，观测数据不凭空消失。
    expect(await svc.listSessions({})).toHaveLength(1);
    expect(await svc.listMessages({ sessionId: 's1' })).toHaveLength(1);
    expect(await svc.listLlmCalls({})).toHaveLength(1);
    expect(await svc.listErrors({})).toHaveLength(1);
  });

  it('PG 读出来的数据与内存合并，不会因为 PG 缺一条就丢一条', async () => {
    const queries: string[] = [];
    const pg = {
      isEnabled: true,
      query: async (sql: string) => {
        queries.push(sql);
        if (sql.includes('INSERT')) throw new Error('pg down');
        if (sql.includes('FROM bot_session')) {
          return [{
            bot_id: 'bot-1', session_id: 's_pg', bot_name: 'PG 会话', pipeline_id: '', pipeline_name: '',
            message_count: 7, start_time: 1000, last_activity: 2000, is_active: true,
            platform: 'dingtalk', user_id: 'u9', user_name: 'PG 用户',
            metadata_timestamp: null, metadata_role: null,
          }];
        }
        return [];
      },
    };
    const svc = new BotMonitoringStoreService(pg as never);
    // 内存里有一条 PG 没写进去的会话。
    await svc.upsertSession({ botId: 'bot-1', sessionId: 's_mem', messageCount: 1 });

    const rows = await svc.listSessions({});
    expect(rows.map((r) => r.session_id).sort()).toEqual(['s_mem', 's_pg']);
    const pgRow = rows.find((r) => r.session_id === 's_pg');
    expect(pgRow?.message_count).toBe(7);
    expect(pgRow?.user_name).toBe('PG 用户');
  });

  /* ── 会话服务接入 ─────────────────────────────────────── */

  it('会话服务把消息与会话写进 PG，换个实例仍能读到', async () => {
    const pg = {
      isEnabled: true,
      query: async (sql: string) => {
        if (sql.includes('INSERT') || sql.includes('SELECT') || sql.includes('FROM')) {
          if (sql.includes('FROM bot_message')) {
            return [{
              id: 's1-1', ts: 1000, bot_id: 'bot-1', bot_name: '', pipeline_id: '', pipeline_name: '',
              message_content: '历史消息', session_id: 's1', status: 'success', level: 'info',
              platform: '', user_id: '', user_name: '', runner_name: null, variables: null, role: 'user',
            }];
          }
          if (sql.includes('FROM bot_session')) {
            return [{
              bot_id: 'bot-1', session_id: 's1', bot_name: '', pipeline_id: '', pipeline_name: '',
              message_count: 1, start_time: 1000, last_activity: 1000, is_active: true,
              platform: '', user_id: '', user_name: '', metadata_timestamp: null, metadata_role: null,
            }];
          }
        }
        return [];
      },
    };
    const store = new BotMonitoringStoreService(pg as never);
    const sessions = new BotSessionService(store);
    sessions.touch({ rawText: '你好', conversationType: '1', senderStaffId: 'u1' } as never, { botId: 'bot-1' });
    sessions.recordMessage('person_u1', 'user', '你好', { botId: 'bot-1' });

    // 模拟重启：新的会话服务实例（内存是空的），靠 PG 读回历史。
    const afterRestart = new BotSessionService(store);
    const msgs = await afterRestart.messages('s1');
    expect(msgs.messages.map((m) => m.message_content)).toContain('历史消息');
    const analysis = await afterRestart.analysis('s1');
    expect(analysis.found).toBe(true);
  });
});

describe('extractUsage 模型 token 用量解析', () => {
  it('OpenAI 兼容：prompt_tokens / completion_tokens / total_tokens', () => {
    const u = extractUsage('openai-chat-completions', {
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
    expect(u).toEqual({ inputTokens: 100, outputTokens: 20, totalTokens: 120 });
  });

  it('Anthropic：input_tokens / output_tokens', () => {
    const u = extractUsage('anthropic-messages', { usage: { input_tokens: 30, output_tokens: 7 } });
    expect(u).toEqual({ inputTokens: 30, outputTokens: 7, totalTokens: 37 });
  });

  it('Gemini：usageMetadata 的 promptTokenCount / candidatesTokenCount', () => {
    const u = extractUsage('gemini-generate-content', {
      usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 5, totalTokenCount: 16 },
    });
    expect(u).toEqual({ inputTokens: 11, outputTokens: 5, totalTokens: 16 });
  });

  it('供应商没返回 usage 时全为 0，不估算', () => {
    expect(extractUsage('openai-chat-completions', {})).toEqual({
      inputTokens: 0, outputTokens: 0, totalTokens: 0,
    });
  });
});
