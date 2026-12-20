import { describe, expect, it, vi } from 'vitest';
import {
  fetchPipelines, fetchPipeline, createPipeline, updatePipeline, copyPipeline, deletePipeline,
} from '../../src/features/bot-console/bot-api.js';

const { requestMock } = vi.hoisted(() => ({
  requestMock: vi.fn(async () => ({ ok: true })),
}));

vi.mock('@shared/api/request.js', () => ({ request: requestMock }));

/**
 * 独立流水线接口的 URL / 方法口径（对齐 LangBot /api/v1/pipelines 的 CRUD + copy）。
 * 本项目 base 是 /api，故路径为 /bot/pipelines。
 */
const lastCall = () => requestMock.mock.calls[requestMock.mock.calls.length - 1];

describe('流水线接口 URL 口径（对齐 LangBot）', () => {
  it('列表与详情：GET /bot/pipelines 与 /bot/pipelines/:id', async () => {
    await fetchPipelines();
    expect(lastCall()).toEqual(['/bot/pipelines']);
    await fetchPipeline('p-1');
    expect(lastCall()[0]).toBe('/bot/pipelines/p-1');
  });

  it('新建：POST body 带 name/config', async () => {
    await createPipeline({ name: '聊天', config: { ai: {} } });
    const [path, opts] = lastCall();
    expect(path).toBe('/bot/pipelines');
    expect(opts.method).toBe('POST');
    expect(JSON.parse(opts.body)).toEqual({ name: '聊天', config: { ai: {} } });
  });

  it('更新：PUT /bot/pipelines/:id', async () => {
    await updatePipeline('p-1', { name: '新名' });
    const [path, opts] = lastCall();
    expect(path).toBe('/bot/pipelines/p-1');
    expect(opts.method).toBe('PUT');
    expect(JSON.parse(opts.body)).toEqual({ name: '新名' });
  });

  it('复制：POST /bot/pipelines/:id/copy；删除：DELETE', async () => {
    await copyPipeline('p-1');
    expect(lastCall()[0]).toBe('/bot/pipelines/p-1/copy');
    expect(lastCall()[1].method).toBe('POST');
    await deletePipeline('p-1');
    expect(lastCall()[0]).toBe('/bot/pipelines/p-1');
    expect(lastCall()[1].method).toBe('DELETE');
  });
});
