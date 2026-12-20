import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import DynamicCredentialField from '../../../src/components/DynamicCredentialField.vue';

/**
 * 动态凭据字段渲染器：按渠道清单里的字段类型分发控件。
 * 这是 LangBot DynamicFormItemComponent 的等价实现，锁住「类型 → 控件」的映射。
 */
const mountField = (field, props = {}) => mount(DynamicCredentialField, {
  props: { field, modelValue: '', ...props },
});

describe('DynamicCredentialField 按类型渲染', () => {
  it('字符串：单行输入框', () => {
    const w = mountField({ key: 'user_id', label: '用户 ID', type: 'string' });
    expect(w.find('input[type="text"]').exists()).toBe(true);
    expect(w.find('textarea').exists()).toBe(false);
  });

  it('密钥字段：密文框 + 显示/隐藏开关', () => {
    const w = mountField({ key: 'token', label: '令牌', type: 'string', secret: true });
    expect(w.find('input[type="password"]').exists()).toBe(true);
    // LangBot 的 secret 类型也走密文框
    const w2 = mountField({ key: 'token2', label: '令牌', type: 'secret' });
    expect(w2.find('input[type="password"]').exists()).toBe(true);
  });

  it('多行文本：textarea', () => {
    const w = mountField({ key: 'prompt', label: '提示词', type: 'text' });
    expect(w.find('textarea').exists()).toBe(true);
  });

  it('布尔：开关', () => {
    const w = mountField({ key: 'flag', label: '开关', type: 'boolean' }, { modelValue: true });
    expect(w.find('.el-switch').exists()).toBe(true);
  });

  it('数值：数字输入框', () => {
    const w = mountField({ key: 'port', label: '端口', type: 'integer' }, { modelValue: 8080 });
    expect(w.find('.el-input-number').exists()).toBe(true);
  });

  it('下拉：渲染选项', () => {
    const w = mountField({
      key: 'mode', label: '连接模式', type: 'select',
      options: [{ value: 'reverse_ws', label: '反向 WS' }, { value: 'forward_ws', label: '正向 WS' }],
    });
    expect(w.find('.el-select').exists()).toBe(true);
  });

  it('字符串数组：列表 + 增删按钮', async () => {
    const w = mountField({ key: 'bridges', label: '桥接', type: 'array[string]' }, { modelValue: ['a'] });
    expect(w.findAll('.df-list-row').length).toBe(1);
    // 行内第一个按钮是删除，最后一个是「添加」
    const buttons = w.findAll('.el-button');
    await buttons[buttons.length - 1].trigger('click');
    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual(['a', '']);
    await buttons[0].trigger('click');
    expect(w.emitted('update:modelValue').at(-1)[0]).toEqual([]);
  });

  it('JSON：文本框并校验格式', () => {
    const w = mountField({ key: 'cfg', label: '配置', type: 'json' }, { modelValue: '{oops' });
    expect(w.find('textarea').exists()).toBe(true);
    expect(w.text()).toContain('JSON 格式不正确');
  });

  it('展示型字段：只给说明，不给输入框', () => {
    const w = mountField({
      key: 'webhook_url', label: '回调地址', type: 'webhook-url', description: '保存后复制到平台后台',
    });
    expect(w.text()).toContain('保存后复制到平台后台');
    expect(w.find('input').exists()).toBe(false);
  });

  it('只读系统项：运行时无值时隐藏，有值时可复制', async () => {
    const field = { key: '__system.onebot_ws_url', label: '协议端地址', type: 'string', readonly: true };
    const hidden = mountField(field);
    expect(hidden.find('.df-system').exists()).toBe(false);

    const shown = mountField(field, { systemContext: { onebot_ws_url: 'ws://127.0.0.1:8080' } });
    expect(shown.find('.df-system-value').text()).toBe('ws://127.0.0.1:8080');
  });

  it('条件禁用：保留可见并给出原因', () => {
    const w = mountField(
      { key: 'x', label: 'X', type: 'string' },
      { disabled: true, disabledTooltip: '沙箱模式已开启' },
    );
    expect(w.find('input').attributes('disabled')).toBeDefined();
    expect(w.find('.df-lock').exists()).toBe(true);
  });
});
