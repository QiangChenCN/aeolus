import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import BotCommandPanel from '../../../src/features/bot-console/BotCommandPanel.vue';
import { normalizeCommandSettings } from '../../../src/features/bot-console/command-settings.js';

/**
 * 系统命令面板（对齐 LangBot 的 SystemCommandsSheet）。
 *
 * 面板只编辑 command_settings；真实生效在端命令中间件（后端有对应用例）。
 */
const COMMANDS = [
  { name: 'help', group: 'session', aliases: [], description: '列出可用命令', defaultEnabled: true, defaultPermission: 'everyone' },
  { name: 'new', group: 'session', aliases: ['reset'], description: '开启新会话', defaultEnabled: true, defaultPermission: 'everyone' },
  { name: 'whoami', group: 'info', aliases: [], description: '显示发送者与会话 ID', defaultEnabled: true, defaultPermission: 'everyone' },
  { name: 'model', group: 'admin', aliases: [], description: '查看或切换会话模型', defaultEnabled: false, defaultPermission: 'admins' },
];

const mountPanel = (props = {}) => mount(BotCommandPanel, {
  props: {
    commands: COMMANDS,
    modelValue: normalizeCommandSettings(null),
    plugins: [],
    ...props,
  },
});

/** 触发 Element Plus 控件的选中动作（radio / segmented 内部 input 的 change 事件）。 */
const pick = async (control) => {
  await control.find('input').trigger('change');
};

/** 打开系统命令抽屉（对齐 LangBot 的 SystemCommandsSheet）。 */
const openDrawer = async (w) => {
  const btn = w.findAll('button').find((b) => b.text().includes('设置权限'));
  await btn.trigger('click');
  await w.vm.$nextTick();
};

describe('BotCommandPanel 系统命令面板', () => {
  it('展示启用数；系统命令分组在抽屉里', async () => {
    const w = mountPanel();
    expect(w.find('.bl-cmd-count').text()).toBe('系统命令 · 3/4');
    await openDrawer(w);
    const groups = document.querySelectorAll('.el-drawer .bl-cmd-group-title');
    // 三个命令分组（插件分组在主面板）
    expect(Array.from(groups).map((n) => n.textContent)).toEqual(['会话', '信息', '管理']);
    expect(w.findAll('.bl-cmd-group-title').some((n) => n.text() === '插件')).toBe(true);
    document.body.innerHTML = '';
  });

  it('抽屉里的命令名带当前前缀，别名一起显示', async () => {
    const w = mountPanel();
    await openDrawer(w);
    const drawer = document.querySelector('.el-drawer');
    expect(drawer.textContent).toContain('/help');
    expect(drawer.textContent).toContain('/reset');
    document.body.innerHTML = '';
  });

  it('关掉某条命令写回 builtin.enabled', async () => {
    const w = mountPanel();
    await openDrawer(w);
    const items = Array.from(document.querySelectorAll('.el-drawer .bl-cmd-item'));
    items[0].querySelector('.el-switch input').click();
    await w.vm.$nextTick();

    const next = w.emitted('update:modelValue').at(-1)[0];
    expect(next.builtin.help.enabled).toBe(false);
    expect(next.builtin.help.permission).toBe('everyone');
    document.body.innerHTML = '';
  });

  it('权限改为「仅管理员」写回 builtin.permission', async () => {
    const w = mountPanel();
    w.vm.setBuiltin('help', { permission: 'admins' });
    await w.vm.$nextTick();
    const next = w.emitted('update:modelValue').at(-1)[0];
    expect(next.builtin.help.permission).toBe('admins');
  });

  it('默认关闭的命令展示为关闭状态', async () => {
    const w = mountPanel();
    await openDrawer(w);
    const items = Array.from(document.querySelectorAll('.el-drawer .bl-cmd-item'));
    const modelItem = items[3];
    expect(modelItem.textContent).toContain('/model');
    expect(modelItem.querySelector('.el-switch').className).not.toContain('is-checked');
    document.body.innerHTML = '';
  });

  it('命令前缀在弹出层里可改，写回 prefixes', async () => {
    const w = mountPanel();
    const btn = w.find('.bl-cmd-prefix-btn');
    await btn.trigger('click');
    await w.vm.$nextTick();
    const input = document.querySelector('.bl-cmd-prefix-pop .el-input__inner');
    input.value = '!';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }));
    await w.vm.$nextTick();
    const next = w.emitted('update:modelValue').at(-1)[0];
    expect(next.prefixes).toEqual(['/', '!']);
    document.body.innerHTML = '';
  });

  it('管理员来自会话监控，不在命令面板里编辑', () => {
    const w = mountPanel({
      modelValue: normalizeCommandSettings({ admins: ['u1001', 'u1002'] }),
    });
    expect(w.text()).toContain('当前有 2 位管理员。');
    expect(w.text()).toContain('管理员在「会话监控」中设置。');
    expect(w.emitted('open-sessions')).toBeFalsy();
  });

  it('没有权限时的行为可切换', async () => {
    const w = mountPanel();
    const radios = w.findAll('.bl-cmd-field .el-segmented__item');
    await pick(radios[1]);

    const next = w.emitted('update:modelValue').at(-1)[0];
    expect(next.denied_reply).toBe('notice');
  });

  it('插件列表为空时给出空态', () => {
    const w = mountPanel();
    expect(w.text()).toContain('还没有添加插件');
  });

  it('插件列表有数据时逐条展示', () => {
    const w = mountPanel({ plugins: [{ author: 'acme', name: 'demo' }] });
    expect(w.text()).toContain('acme/demo');
  });
});

describe('command-settings 归一化', () => {
  it('空值补齐成完整结构', () => {
    const s = normalizeCommandSettings(null);
    expect(s.enabled).toBe(true);
    expect(s.prefixes).toEqual(['/']);
    expect(s.builtin).toEqual({});
    expect(s.admins).toEqual([]);
    expect(s.denied_reply).toBe('silent');
  });

  it('非法前缀与权限回落默认', () => {
    const s = normalizeCommandSettings({
      prefixes: ['/ a', '  '],
      builtin: { help: { permission: 'root' }, bad: 'x' },
      denied_reply: 'whatever',
    });
    expect(s.prefixes).toEqual(['/']);
    // 整条都非法时不保留条目（与后端一致）
    expect(s.builtin.help).toBeUndefined();
    expect(s.builtin.bad).toBeUndefined();
    expect(s.denied_reply).toBe('silent');
  });

  it('保留已保存的逐条命令设置', () => {
    const s = normalizeCommandSettings({
      builtin: { help: { enabled: false, permission: 'admins' } },
      admins: ['u1'],
    });
    expect(s.builtin.help).toEqual({ enabled: false, permission: 'admins' });
    expect(s.admins).toEqual(['u1']);
  });
});
