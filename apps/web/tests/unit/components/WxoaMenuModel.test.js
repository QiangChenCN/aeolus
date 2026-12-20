import { describe, it, expect } from 'vitest';
import {
  createButton, MAX_SUB_BUTTONS, MAX_TOP_BUTTONS, MENU_ERROR_LABELS, MENU_TYPE_LABELS,
  byteLength, newButtonId, normalizeMenu, toWechatBody, validateButton, validateMenu,
} from '../../../src/features/bot-console/wxoa-menu-model.js';

/**
 * 公众号自定义菜单模型（对齐 LangBot 的 wxoa-menu-model.ts）。
 *
 * 与后端 bot-wxoa-menu.ts 同源：限制、错误码、微信请求体三处一致。
 */
describe('公众号菜单模型', () => {
  it('限制常量与 LangBot 一致', () => {
    expect(MAX_TOP_BUTTONS).toBe(3);
    expect(MAX_SUB_BUTTONS).toBe(5);
    expect(Object.keys(MENU_TYPE_LABELS)).toEqual(['view', 'miniprogram', 'reply', 'ai', 'event', 'group']);
  });

  it('每个错误码都有中文提示', () => {
    const codes = [
      'nameRequired', 'nameTooLong', 'urlInvalid', 'urlTooLong', 'appidRequired',
      'pagepathRequired', 'textRequired', 'textTooLong', 'keyRequired',
      'keyReserved', 'keyTooLong', 'groupEmpty', 'unsupported',
    ];
    for (const code of codes) {
      expect(MENU_ERROR_LABELS[code]).toBeTruthy();
    }
  });

  it('归一化丢掉非对象按钮', () => {
    const menu = normalizeMenu({ buttons: [{ id: 'a', name: 'x', type: 'reply', text: 'hi' }, 'bad'] });
    expect(menu.buttons).toHaveLength(1);
    expect(normalizeMenu(null).buttons).toEqual([]);
  });

  it('新建按钮默认固定回复且 id 合法', () => {
    const b = createButton('菜单 1');
    expect(b.type).toBe('reply');
    expect(b.name).toBe('菜单 1');
    expect(b.id).toMatch(/^[0-9a-f]{8}$/);
    expect(newButtonId()).toMatch(/^[0-9a-f]{8}$/);
  });

  it('校验错误码与后端一致', () => {
    expect(validateButton({ name: '', type: 'view' }, 'top')).toContain('nameRequired');
    expect(validateButton({ name: 'x'.repeat(20), type: 'reply', text: 'hi' }, 'top')).toContain('nameTooLong');
    expect(validateButton({ name: 'x'.repeat(20), type: 'reply', text: 'hi' }, 'sub')).not.toContain('nameTooLong');
    expect(validateButton({ name: 'ok', type: 'view', url: 'not-a-url' }, 'top')).toContain('urlInvalid');
    expect(validateButton({ name: 'ok', type: 'event', key: 'lb:x' }, 'top')).toContain('keyReserved');
    expect(validateButton({ name: 'ok', type: 'group' }, 'top')).toContain('groupEmpty');
  });

  it('整份菜单的错误按按钮 id 归集', () => {
    const errors = validateMenu({
      buttons: [
        { id: 'b1', name: '官网', type: 'view', url: 'https://example.com' },
        { id: 'b2', name: '', type: 'reply', text: '' },
      ],
    });
    expect(errors.b1).toBeUndefined();
    expect(errors.b2).toContain('nameRequired');
  });

  it('微信请求体与后端一致', () => {
    const body = toWechatBody({
      buttons: [
        { id: 'b1', name: '官网', type: 'view', url: 'https://example.com' },
        { id: 'b2', name: '价格', type: 'reply', text: '9.9' },
        { id: 'b3', name: '问 AI', type: 'ai', text: '介绍一下' },
        { id: 'g1', name: '更多', type: 'group', sub_buttons: [{ id: 's1', name: '价格', type: 'reply', text: '9.9' }] },
      ],
    });
    expect(body.button[0]).toEqual({ type: 'view', name: '官网', url: 'https://example.com' });
    expect(body.button[1]).toEqual({ type: 'click', name: '价格', key: 'lb:r:b2' });
    expect(body.button[2]).toEqual({ type: 'click', name: '问 AI', key: 'lb:a:b3' });
    expect(body.button[3].sub_button[0]).toEqual({ type: 'click', name: '价格', key: 'lb:r:s1' });
  });

  it('按字节计算长度（中文 3 字节）', () => {
    expect(byteLength('菜单')).toBe(6);
  });
});
