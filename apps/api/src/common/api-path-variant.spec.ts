import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { hasApiPathStructureAnomaly } from './api-path-variant.js';

/**
 * API 路径结构变体检测。
 *
 * 回归重点：路径**参数值**里含大写字母或需要百分号编码时，不能被判成「路径变体」。
 * 群聊 session_id 形如
 * `groupmember_27_ciduthYrLpCwomCf90e1nnSFQ==_01296463521217010`
 * （钉钉 conversationId 是 base64 风格，必带大写；前端 encodeURIComponent 又会把
 * `=` 编成 `%3D%3D`），早先的「整条路径规范化比较」会把它们一律 404，
 * 导致群聊会话监控（messages / analysis / reset-context）完全不可用，
 * 而单聊 session_id 全小写无特殊字符所以看不出问题。
 */
describe('hasApiPathStructureAnomaly', () => {
  it('放行普通路径', () => {
    expect(hasApiPathStructureAnomaly('/api/bot/sessions')).toBe(false);
    expect(hasApiPathStructureAnomaly('/api/bot/sessions/person_123/messages')).toBe(false);
  });

  it('放行参数含大写字母的路径（群聊 conversationId 是 base64 风格）', () => {
    expect(hasApiPathStructureAnomaly('/api/bot/sessions/GROUP_x/messages')).toBe(false);
    expect(
      hasApiPathStructureAnomaly(
        '/api/bot/sessions/groupmember_27_ciduthYrLpCwomCf90e1nnSFQ==_01296463521217010/messages',
      ),
    ).toBe(false);
  });

  it('放行参数被百分号编码的路径（前端 encodeURIComponent）', () => {
    expect(
      hasApiPathStructureAnomaly(
        '/api/bot/sessions/groupmember_27_ciduthYrLpCwomCf90e1nnSFQ%3D%3D_01296463521217010/messages',
      ),
    ).toBe(false);
    expect(hasApiPathStructureAnomaly('/api/bot/bots/dingtalk%3Aachievement')).toBe(false);
  });

  it('放行中文等需要编码的路径参数', () => {
    expect(hasApiPathStructureAnomaly('/api/bot/sessions/%E4%B8%AD%E6%96%87/messages')).toBe(false);
  });

  it('拒绝连续斜杠', () => {
    expect(hasApiPathStructureAnomaly('/api//bot/sessions')).toBe(true);
    expect(hasApiPathStructureAnomaly('/api/bot//sessions/x/messages')).toBe(true);
  });

  it('拒绝尾斜杠', () => {
    expect(hasApiPathStructureAnomaly('/api/bot/sessions/')).toBe(true);
    expect(hasApiPathStructureAnomaly('/api/')).toBe(true);
  });

  it('放行根路径', () => {
    expect(hasApiPathStructureAnomaly('/')).toBe(false);
  });
});

/**
 * 路由层回归：中间件挂在 Nest 路由之前，路径参数里的值不能被当成「路径变体」拦掉。
 *
 * 这里复刻 main.ts 的中间件（同一份判定函数），用真实的 Express/Nest 路由验证：
 * 群聊 session_id 必须能到达 handler，否则会话监控对群聊一律 404。
 */
@Controller('bot/sessions')
class ProbeController {
  @Get(':id/messages')
  messages(@Param('id') id: string): { id: string } {
    return { id };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('API 路径变体中间件（路由层）', () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let base: string;

  beforeAll(async () => {
    app = await NestFactory.create(ProbeModule, { logger: false });
    // 与 main.ts 一致：全局前缀 api。
    app.setGlobalPrefix('api');
    // 与 main.ts 完全一致：Express 层中间件，挂在 Nest 路由之前（listen 时才注册路由）。
    app.use((req: { url: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
      const raw = (req.url || '/').split('?')[0];
      if (raw.startsWith('/api') && hasApiPathStructureAnomaly(raw)) {
        res.status(404).json({ code: 404, message: 'Not Found', path: raw });
        return;
      }
      next();
    });
    await app.listen(0);
    base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  const get = async (sessionId: string): Promise<{ status: number; body: string }> => {
    const res = await fetch(`${base}/api/bot/sessions/${encodeURIComponent(sessionId)}/messages`);
    return { status: res.status, body: await res.text() };
  };

  it('群聊 session_id（含大写与 =）能到达 handler', async () => {
    const sid = 'groupmember_27_ciduthYrLpCwomCf90e1nnSFQ==_01296463521217010';
    const { status, body } = await get(sid);
    expect(status).toBe(200);
    expect(JSON.parse(body).id).toBe(sid);
  });

  it('单聊 session_id 同样能到达 handler', async () => {
    const sid = 'person_01296463521217010';
    const { status, body } = await get(sid);
    expect(status).toBe(200);
    expect(JSON.parse(body).id).toBe(sid);
  });

  it('结构性变体仍被拒绝', async () => {
    const res = await fetch(`${base}/api/bot/sessions//x/messages`);
    expect(res.status).toBe(404);
  });
});

/**
 * 根因对照：旧判定（整条路径规范化后比较）会把群聊 session_id 判成「路径变体」而 404。
 *
 * 这条断言把根因钉死 —— 旧判定下群聊会话监控必然不可用，而单聊 session_id
 * 全小写无特殊字符不受影响，所以现场表现是「单聊正常、群聊加载失败」。
 */
describe('旧判定（回归对照）', () => {
  const oldRejects = (raw: string): boolean => {
    let p = raw;
    try {
      p = decodeURIComponent(p);
    } catch {
      /* 非法百分号编码：保持原样 */
    }
    p = p.replace(/\/{2,}/g, '/').toLowerCase();
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return p !== raw;
  };

  it('旧判定会拦掉群聊 session_id，却放行单聊', () => {
    const group = '/api/bot/sessions/groupmember_27_ciduthYrLpCwomCf90e1nnSFQ%3D%3D_01296463521217010/messages';
    const person = '/api/bot/sessions/person_01296463521217010/messages';
    expect(oldRejects(group)).toBe(true);
    expect(oldRejects(person)).toBe(false);
  });
});
