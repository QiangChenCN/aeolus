import { describe, it, expect } from 'vitest';
import {
  isEmptyMessage, parseMessageChain, quoteText, visibleComponents,
} from '../../../src/features/bot-console/message-content.js';

/**
 * 消息组件链解析（对齐 LangBot 的 MessageContentRenderer.parseContent）。
 *
 * 关键判定：只有「能解析成带 type 的数组」才算组件链，否则一律按纯文本渲染。
 */
describe('消息组件链解析', () => {
  it('组件链 JSON 解析出组件', () => {
    const chain = parseMessageChain('[{"type":"Plain","text":"你好"}]');
    expect(chain).toHaveLength(1);
    expect(chain[0].text).toBe('你好');
  });

  it('纯文本不是组件链', () => {
    expect(parseMessageChain('你好')).toBeNull();
    expect(parseMessageChain('')).toBeNull();
    expect(parseMessageChain('   ')).toBeNull();
  });

  it('数组但首项没有 type 也不算组件链', () => {
    expect(parseMessageChain('[1,2,3]')).toBeNull();
    expect(parseMessageChain('[]')).toBeNull();
  });

  it('非法的 JSON 不抛错，按纯文本处理', () => {
    expect(parseMessageChain('{broken')).toBeNull();
  });

  it('Source 组件不可见', () => {
    const chain = [
      { type: 'Source', id: 'm1' },
      { type: 'Plain', text: '你好' },
    ];
    expect(visibleComponents(chain)).toHaveLength(1);
    expect(visibleComponents(chain)[0].type).toBe('Plain');
  });

  it('引用原文取 origin 里的 Plain 文本', () => {
    expect(
      quoteText({ type: 'Quote', origin: [{ type: 'Plain', text: '被引用的话' }] }),
    ).toBe('被引用的话');
    expect(quoteText({ type: 'Quote' })).toBe('[Quote]');
  });

  it('空消息判定与 LangBot 一致', () => {
    expect(isEmptyMessage('')).toBe(true);
    expect(isEmptyMessage('[]')).toBe(true);
    expect(isEmptyMessage('""')).toBe(true);
    expect(isEmptyMessage('文本')).toBe(false);
  });
});
