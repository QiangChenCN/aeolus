import { BotPipelineService } from './bot-pipeline.service.js';

/**
 * 独立流水线实体（对齐 LangBot LegacyPipeline）：列表 / 多实体 / 详情 / 复制 / 删除。
 *
 * PG 未启用时降级为纯内存——这里用 isEnabled:false 直接测实体语义，
 * 不碰数据库；启动期 DDL 由 bots-module 装配冒烟覆盖。
 */
function newService(): BotPipelineService {
  return new BotPipelineService({ isEnabled: false, query: async () => [] } as never);
}

describe('BotPipelineService 独立流水线实体', () => {
  it('create/list/get：多实体共存，config 归一，id 唯一', async () => {
    const svc = newService();
    const a = await svc.create({
      name: '默认流水线',
      config: { ai: { runner: { 'group-context': 'group' } }, stages: [{ id: 'process', enabled: false }] },
    });
    const b = await svc.create({ name: '客服问答', description: 'desc' });
    expect(a.id).toBeTruthy();
    expect(b.id).not.toBe(a.id);
    const list = await svc.list();
    expect(list.map((p) => p.name)).toEqual(['客服问答', '默认流水线']); // 按名称排序
    const got = await svc.get(a.id);
    expect(got?.config.ai?.runner?.['group-context']).toBe('group');
    expect(got?.config.stages).toEqual(expect.arrayContaining([{ id: 'process', enabled: false }]));
    expect((await svc.get('missing'))).toBeNull();
  });

  it('update 只改提交的字段，保护 id / created_at', async () => {
    const svc = newService();
    const p = await svc.create({ name: '原名', description: '原描述' });
    const updated = await svc.update(p.id, { name: '新名' });
    expect(updated?.id).toBe(p.id);
    expect(updated?.created_at).toBe(p.created_at);
    expect(updated?.name).toBe('新名');
    expect(updated?.description).toBe('原描述');
    expect((await svc.update('missing', { name: 'x' }))).toBeNull();
  });

  it('copy：名字加 (Copy)，非默认，config 复制', async () => {
    const svc = newService();
    const p = await svc.create({ name: '聊天', isDefault: true, config: { ai: { runner: { 'group-context': 'group' } } } });
    const copy = await svc.copy(p.id);
    expect(copy?.name).toBe('聊天 (Copy)');
    expect(copy?.is_default).toBe(false);
    expect(copy?.config.ai?.runner?.['group-context']).toBe('group');
    expect(copy?.id).not.toBe(p.id);
    expect((await svc.copy('missing'))).toBeNull();
  });

  it('remove：删除后不再可查', async () => {
    const svc = newService();
    const p = await svc.create({ name: '待删' });
    expect(await svc.remove(p.id)).toBe(true);
    expect(await svc.get(p.id)).toBeNull();
    expect(await svc.remove(p.id)).toBe(false);
  });

  it('空名称拒绝创建', async () => {
    const svc = newService();
    await expect(svc.create({ name: '   ' })).rejects.toThrow('流水线名称不能为空');
  });
});
