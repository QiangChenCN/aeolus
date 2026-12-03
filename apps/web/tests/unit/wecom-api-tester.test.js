import { describe, it, expect, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia } from 'pinia';
import WecomApiTester from '../../src/features/wecom-settings/WecomApiTester.vue';
import { wecomSchema, wecomInvoke } from '@shared/api/wecom.js';

/* 友好测试台回归：目录浏览 → 选中方法 → 按 schema 生成表单 → 执行调用。 */
const catalog = [
  {
    name: 'calendar', description: '日历服务', skills: [], methods: [
      { name: 'calendar.schedules.list', description: '查询日程列表' },
    ],
  },
  {
    name: 'chat', description: '会话服务', skills: [], methods: [
      { name: 'chat.messages.list', description: '拉取消息' },
    ],
  },
];
const detail = {
  method: 'calendar.schedules.list',
  description: '查询日程列表',
  request: { $ref: 'ListReq' },
  schemas: {
    ListReq: {
      type: 'object',
      properties: {
        begin_time: { type: 'string', description: '开始时间' },
        limit: { type: 'integer', description: '条数' },
      },
      required: ['begin_time'],
    },
  },
};

vi.mock('@shared/api/wecom.js', () => ({
  wecomSchema: vi.fn(async (name) => (name ? { ok: true, data: detail } : { ok: true, data: catalog })),
  wecomInvoke: vi.fn(async () => ({ ok: true, stdout: '{}' })),
}));

const mountTester = () => mount(WecomApiTester, {
  global: { plugins: [createPinia()], directives: { perm: {} } },
});

describe('企业微信 CLI 功能测试台', () => {
  it('加载目录并展示服务分组与方法，可搜索过滤', async () => {
    const wrapper = mountTester();
    await flushPromises();
    expect(wrapper.text()).toContain('2 个方法可用');
    expect(wrapper.text()).toContain('schedules.list');
    expect(wrapper.text()).toContain('messages.list');

    await wrapper.find('input').setValue('chat');
    await flushPromises();
    expect(wrapper.text()).not.toContain('schedules.list');
    expect(wrapper.text()).toContain('messages.list');
  });

  it('选中方法后按 schema 生成表单，执行时正确拆分 service/method', async () => {
    vi.mocked(wecomInvoke).mockClear();
    const wrapper = mountTester();
    await flushPromises();

    const method = wrapper.findAll('.method').find((m) => m.text().includes('schedules.list'));
    expect(method).toBeTruthy();
    await method.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('begin_time');
    expect(wrapper.text()).toContain('必填');
    expect(wrapper.text()).toContain('wecom-cli calendar schedules list --json');

    const field = wrapper.findAll('.sf-field').find((f) => f.text().includes('begin_time'));
    await field.find('input').setValue('2026-12-01');
    await flushPromises();

    const runBtn = wrapper.findAll('button').find((b) => b.text().trim() === '执行调用');
    expect(runBtn).toBeTruthy();
    await runBtn.trigger('click');
    await flushPromises();

    expect(wecomInvoke).toHaveBeenCalledWith({
      service: 'calendar',
      method: 'schedules.list',
      json: { begin_time: '2026-12-01' },
    });
  });
});
