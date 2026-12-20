import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { h } from 'vue';
import {
  MENU_SYNC_LABELS,
  PREVIEW_EMPTY,
  PREVIEW_MAX_LINES,
  PREVIEW_WELCOME,
  menuSyncState,
  pushChatLines,
  restoreLangBotButtons,
  simulateButton,
} from '../../src/features/bot-console/wxoa-menu-preview.js';
import { describeWechatError, WECHAT_ERROR_HINTS } from '../../src/features/bot-console/wxoa-menu-model.js';

const { publishBotMenu, importBotMenu, ElMessage } = vi.hoisted(() => ({
  publishBotMenu: vi.fn(),
  importBotMenu: vi.fn(),
  ElMessage: { success: vi.fn(), warning: vi.fn() },
}));
vi.mock('@shared/api/dashboards.js', () => ({ publishBotMenu }));
vi.mock('../../src/features/bot-console/bot-api.js', () => ({ importBotMenu }));
vi.mock('element-plus', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, ElMessage };
});
import BotWxoaMenuPanel from '../../src/features/bot-console/BotWxoaMenuPanel.vue';

/**
 * 公众号菜单预览与导入（对齐 LangBot 的 WxoaMenuEditor）。
 *
 * 覆盖：点击模拟产生的对话行、对话行保留条数、导入后还原本项目按钮、同步状态判定。
 */
describe('公众号菜单预览与导入', () => {
  it('固定回复按钮产生「系统提示 + 机器人回复」两行', () => {
    const lines = simulateButton({ type: 'reply', name: '价格', text: '9.9 元' });
    expect(lines).toHaveLength(2);
    expect(lines[0].role).toBe('system');
    expect(lines[0].text).toContain('价格');
    expect(lines[1]).toEqual({ role: 'bot', text: '9.9 元' });
  });

  it('AI 按钮产生「系统提示 + 用户发言 + 机器人回复」三行', () => {
    const lines = simulateButton({ type: 'ai', name: '问 AI', text: '今天天气' });
    expect(lines.map((l) => l.role)).toEqual(['system', 'user', 'bot']);
    expect(lines[1].text).toBe('今天天气');
    expect(lines[2].muted).toBe(true);
  });

  it('跳转链接 / 小程序 / 自定义事件各产生一条系统提示', () => {
    expect(simulateButton({ type: 'view', name: '官网', url: 'https://e.com' })).toHaveLength(1);
    expect(simulateButton({ type: 'view', name: '官网', url: 'https://e.com' })[0].text)
      .toContain('https://e.com');
    expect(simulateButton({ type: 'miniprogram', name: '小程序', appid: 'wx1' })[0].text)
      .toContain('wx1');
    expect(simulateButton({ type: 'event', name: '下单', key: 'ORDER' })[0].text)
      .toContain('ORDER');
  });

  it('未填写的字段用占位文案', () => {
    expect(simulateButton({ type: 'reply', name: '价格', text: '' })[1].text).toBe(PREVIEW_EMPTY);
  });

  it('子菜单组不产生模拟行', () => {
    expect(simulateButton({ type: 'group', name: '更多' })).toEqual([]);
  });

  it('对话区最多保留 8 行', () => {
    let chat = [];
    for (let i = 0; i < 5; i += 1) {
      chat = pushChatLines(chat, simulateButton({ type: 'reply', name: 'x', text: `t${i}` }));
    }
    expect(chat).toHaveLength(PREVIEW_MAX_LINES);
    expect(chat[chat.length - 1].text).toBe('t4');
  });

  it('导入后把 lb:r: / lb:a: 按钮还原成本项目按钮', () => {
    const imported = {
      buttons: [
        { id: 'x1', name: '价格', type: 'event', key: 'lb:r:b1' },
        { id: 'x2', name: '问 AI', type: 'event', key: 'lb:a:b2' },
        { id: 'x3', name: '下单', type: 'event', key: 'ORDER_QUERY' },
      ],
    };
    const saved = {
      buttons: [
        { id: 'b1', name: '价格', type: 'reply', text: '9.9 元' },
        { id: 'b2', name: '问 AI', type: 'ai', text: '天气' },
      ],
    };
    const restored = restoreLangBotButtons(imported, saved);
    expect(restored.buttons[0]).toEqual({ id: 'b1', name: '价格', type: 'reply', text: '9.9 元' });
    expect(restored.buttons[1]).toEqual({ id: 'b2', name: '问 AI', type: 'ai', text: '天气' });
    // 不是本项目发布的按钮保持原样
    expect(restored.buttons[2]).toEqual(imported.buttons[2]);
  });

  it('本地没有对应按钮时不还原', () => {
    const imported = { buttons: [{ id: 'x1', name: '价格', type: 'event', key: 'lb:r:zz' }] };
    expect(restoreLangBotButtons(imported, { buttons: [] }).buttons[0]).toEqual(imported.buttons[0]);
  });

  it('子菜单里的本项目按钮也能还原', () => {
    const imported = {
      buttons: [{
        id: 'g1', name: '更多', type: 'group',
        sub_buttons: [{ id: 'x1', name: '价格', type: 'event', key: 'lb:r:s1' }],
      }],
    };
    const saved = {
      buttons: [{
        id: 'g0', name: '更多', type: 'group',
        sub_buttons: [{ id: 's1', name: '价格', type: 'reply', text: '9.9' }],
      }],
    };
    const restored = restoreLangBotButtons(imported, saved);
    expect(restored.buttons[0].sub_buttons[0].type).toBe('reply');
    expect(restored.buttons[0].sub_buttons[0].text).toBe('9.9');
  });

  it('同步状态：一致 / 不一致 / 未发布 / 未知', () => {
    const menu = { buttons: [{ name: '官网', type: 'view', url: 'https://e.com' }] };
    const published = { button: [{ name: '官网', type: 'view', url: 'https://e.com' }] };
    expect(menuSyncState(menu, published)).toBe('published');
    expect(menuSyncState(menu, { button: [{ name: '官网', type: 'view', url: 'https://x.com' }] }))
      .toBe('outOfSync');
    expect(menuSyncState({ buttons: [] }, published)).toBe('unpublished');
    expect(menuSyncState(menu, null)).toBe('unknown');
  });

  it('微信在叶子按钮上回空 sub_button 数组时仍判定为已同步', () => {
    const menu = { buttons: [{ name: '官网', type: 'view', url: 'https://e.com' }] };
    const published = {
      button: [{ name: '官网', type: 'view', url: 'https://e.com', sub_button: [] }],
    };
    expect(menuSyncState(menu, published)).toBe('published');
  });

  it('欢迎语与状态文案都有值', () => {
    expect(PREVIEW_WELCOME).toBeTruthy();
    expect(Object.keys(MENU_SYNC_LABELS)).toEqual(['published', 'outOfSync', 'unpublished', 'unknown']);
  });

  it('微信错误码表按 LangBot 的 13 个码逐条落地', () => {
    expect(Object.keys(WECHAT_ERROR_HINTS).map(Number).sort((a, b) => a - b)).toEqual([
      40001, 40013, 40016, 40017, 40018, 40019, 40054, 40055, 40125, 40164, 46003, 48001, 85005,
    ]);
  });

  it('命中的 errcode 返回中文提示并带 errcode', () => {
    expect(describeWechatError(40001, 'invalid credential')).toBe(
      'AppID 或 AppSecret 不正确，请检查机器人配置。 (errcode 40001)',
    );
    expect(describeWechatError(48001, 'api unauthorized')).toContain('没有自定义菜单接口权限');
    expect(describeWechatError(46003, 'menu not found')).toContain('公众号当前没有通过接口发布的菜单');
    expect(describeWechatError('40164', '')).toContain('IP 白名单');
  });

  it('未命中码回退 errmsg，纯文本错误原样显示', () => {
    expect(describeWechatError(99999, '未知错误')).toBe('未知错误');
    expect(describeWechatError(undefined, '当前适配器没有菜单发布能力')).toBe('当前适配器没有菜单发布能力');
    expect(describeWechatError(null, ' 纯文本错误 ')).toBe('纯文本错误');
  });
});

describe('公众号菜单错误展示', () => {
  let wrapper;

  const DialogStub = {
    setup(_props, { slots }) {
      return () => h('div', [slots.default?.(), slots.footer?.()]);
    },
  };
  const ButtonStub = {
    setup(_props, { slots }) {
      return () => h('button', { class: 'menu-button-stub' }, slots.default?.());
    },
  };

  beforeEach(() => {
    publishBotMenu.mockReset();
    importBotMenu.mockReset();
    ElMessage.success.mockReset();
    ElMessage.warning.mockReset();
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
  });

  it('发布失败带 errcode 时显示中文提示，纯文本错误原样显示', async () => {
    publishBotMenu.mockResolvedValue({
      ok: false,
      error: { errcode: 48001, errmsg: 'api unauthorized' },
    });
    wrapper = mount(BotWxoaMenuPanel, {
      props: { botId: 'bot-1', supported: true, modelValue: { buttons: [] } },
      global: {
        stubs: {
          'el-button': ButtonStub, 'el-dropdown': true, 'el-dropdown-menu': true,
          'el-dropdown-item': true, 'el-tag': true, 'el-input': true,
          'el-select': true, 'el-option': true, 'el-icon': true,
          'el-radio-group': true, 'el-radio': true, 'el-dialog': DialogStub,
          BotWxoaMenuPreview: true,
        },
      },
    });
    const save = wrapper.findAll('.menu-button-stub').find((b) => b.text().includes('保存并同步'));
    await save.trigger('click');
    await flushPromises();
    expect(ElMessage.warning).toHaveBeenCalledWith(expect.stringContaining('没有自定义菜单接口权限'));

    publishBotMenu.mockResolvedValue({ ok: false, error: '当前适配器没有菜单发布能力' });
    await save.trigger('click');
    await flushPromises();
    expect(ElMessage.warning).toHaveBeenLastCalledWith('当前适配器没有菜单发布能力');
  });
});
