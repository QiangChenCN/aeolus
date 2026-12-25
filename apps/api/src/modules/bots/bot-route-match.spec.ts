import {
  chatContextOf, evaluateBinding, matchBinding, matchEventFilter, buildEventData,
} from './bot-route-match.js';
import { eventPatternCovers, eventPatternMatches, eventNamespacesOf, routeFilterFields } from './bot-events.js';
import { type EventBinding } from './bot-console.types.js';

/** 事件路由匹配：与 LangBot 的 RuntimeBot 同口径。 */
describe('bot-route-match', () => {
  const binding = (patch: Partial<EventBinding> = {}): EventBinding => ({
    id: 'r1',
    event_pattern: 'message.received',
    target_type: 'processor',
    target_uuid: 'std-achievement',
    target_name: '运力达成查询',
    filters: [],
    priority: 0,
    enabled: true,
    description: '',
    order: 0,
    ...patch,
  });

  const person = { chatType: 'person' as const, isAtBot: false, text: '你好' };

  describe('事件模式匹配', () => {
    it('* 匹配全部事件，ns.* 匹配命名空间下的事件，其余精确匹配', () => {
      expect(eventPatternMatches('message.received', '*')).toBe(true);
      expect(eventPatternMatches('group.member_joined', '*')).toBe(true);
      expect(eventPatternMatches('message.received', 'message.*')).toBe(true);
      expect(eventPatternMatches('message.edited', 'message.*')).toBe(true);
      expect(eventPatternMatches('group.member_joined', 'message.*')).toBe(false);
      expect(eventPatternMatches('message.received', 'message.received')).toBe(true);
      expect(eventPatternMatches('message.received', 'message.receive')).toBe(false);
    });

    it('覆盖关系与 LangBot 前端一致', () => {
      expect(eventPatternCovers('*', 'message.received')).toBe(true);
      expect(eventPatternCovers('message.*', 'message.received')).toBe(true);
      expect(eventPatternCovers('message.*', 'group.member_joined')).toBe(false);
      expect(eventPatternCovers('message.received', 'message.received')).toBe(true);
    });

    it('同一命名空间有两个以上事件时才提供 ns.* 通配', () => {
      expect(eventNamespacesOf(['message.received', 'message.edited'])).toEqual(['message.*']);
      expect(eventNamespacesOf(['dingtalk.card_action'])).toEqual([]);
    });
  });

  describe('过滤条件求值', () => {
    const data = buildEventData({ ...person, chatId: 'c-1', elementTypes: ['Plain', 'At'] });

    it('eq / neq 比较实际值', () => {
      expect(matchEventFilter(data, { field: 'chat_type', operator: 'eq', value: 'person' })).toBe(true);
      expect(matchEventFilter(data, { field: 'chat_type', operator: 'eq', value: 'group' })).toBe(false);
      expect(matchEventFilter(data, { field: 'is_at_bot', operator: 'neq', value: true })).toBe(true);
    });

    it('contains / not_contains / starts_with 作用于文本', () => {
      expect(matchEventFilter(data, { field: 'message_text', operator: 'contains', value: '好' })).toBe(true);
      expect(matchEventFilter(data, { field: 'message_text', operator: 'not_contains', value: '天气' })).toBe(true);
      expect(matchEventFilter(data, { field: 'message_text', operator: 'starts_with', value: '你' })).toBe(true);
      expect(matchEventFilter(data, { field: 'message_text', operator: 'starts_with', value: '好' })).toBe(false);
    });

    it('contains 作用于消息元素类型列表', () => {
      expect(matchEventFilter(data, { field: 'message_element_types', operator: 'contains', value: 'At' })).toBe(true);
      expect(matchEventFilter(data, { field: 'message_element_types', operator: 'contains', value: 'Image' })).toBe(false);
    });

    it('contains 是单值成员判断，不拆分 expected（对齐 LangBot botmgr.py:285-288）', () => {
      expect(matchEventFilter(data, { field: 'message_element_types', operator: 'contains', value: 'At' })).toBe(true);
      expect(matchEventFilter(data, { field: 'message_element_types', operator: 'contains', value: 'Image,At' })).toBe(false);
      expect(matchEventFilter(data, { field: 'message_element_types', operator: 'not_contains', value: 'Image' })).toBe(true);
    });

    it('过滤字段兼容 path 写法（对齐 LangBot botmgr.py:273）', () => {
      expect(matchEventFilter(data, { path: 'chat_type', operator: 'eq', value: 'person' })).toBe(true);
      expect(matchEventFilter(data, { path: 'message_text', operator: 'contains', value: '好' })).toBe(true);
    });

    it('regex 非法表达式不命中', () => {
      expect(matchEventFilter(data, { field: 'message_text', operator: 'regex', value: '[' })).toBe(false);
      expect(matchEventFilter(data, { field: 'message_text', operator: 'regex', value: '^你' })).toBe(true);
    });

    it('会话 ID 参与匹配', () => {
      expect(matchEventFilter(data, { field: 'chat_id', operator: 'eq', value: 'c-1' })).toBe(true);
      expect(matchEventFilter(data, { field: 'chat_id', operator: 'eq', value: 'c-2' })).toBe(false);
    });
  });

  describe('规则求值', () => {
    it('停用的规则不命中，failure code 为 binding_disabled', () => {
      const r = evaluateBinding(binding({ enabled: false }), person);
      expect(r.matched).toBe(false);
      expect(r.failureCode).toBe('binding_disabled');
    });

    it('事件类型与事件模式不符时不命中', () => {
      const r = evaluateBinding(binding(), { ...person, eventType: 'group.member_joined' });
      expect(r.matched).toBe(false);
      expect(r.failureCode).toBe('event_pattern_mismatch');
    });

    it('条件不满足时不命中', () => {
      const r = evaluateBinding(binding({
        filters: [{ field: 'chat_type', operator: 'eq', value: 'group' }],
      }), person);
      expect(r.matched).toBe(false);
      expect(r.failureCode).toBe('filters_mismatch');
    });

    it('严格模式下未知字段直接判失败，原因含可用字段清单', () => {
      const b = binding({
        event_pattern: 'group.member_joined',
        filters: [{ field: 'is_at_bot', operator: 'eq', value: true }],
      });
      const strict = evaluateBinding(b, { ...person, eventType: 'group.member_joined' }, { strictFields: true });
      expect(strict.matched).toBe(false);
      expect(strict.failureCode).toBe('unknown_filter_field');
      expect(strict.unknownFields).toEqual(['is_at_bot']);
      expect(strict.reason).toContain('Available fields: chat_type');
      // 运行期（非严格）按缺值比较，不报未知字段。
      const loose = evaluateBinding(b, { ...person, eventType: 'group.member_joined' });
      expect(loose.failureCode).toBe('filters_mismatch');
    });

    it('pipeline 目标只支持 message.received（processor_incompatible）', () => {
      const b = binding({ target_type: 'pipeline' as any, event_pattern: '*' });
      const r = evaluateBinding(b, { ...person, eventType: 'group.member_joined' });
      expect(r.matched).toBe(false);
      expect(r.failureCode).toBe('processor_incompatible');
      expect(r.reason).toContain('Pipeline targets only support message.received');
      // message.received 不受影响。
      expect(evaluateBinding(b, person).failureCode).toBeUndefined();
    });

    it('event_processor 绑定在路由求值中跳过', () => {
      const b = binding({ target_type: 'event_processor' as any });
      const r = evaluateBinding(b, person);
      expect(r.matched).toBe(false);
      expect(r.failureCode).toBe('event_processor_skipped');
    });

    it('可用过滤字段随事件类型变化', () => {
      expect(routeFilterFields('message.received')).toEqual([
        'chat_id', 'chat_type', 'is_at_bot', 'message_element_types', 'message_text',
      ]);
      expect(routeFilterFields('group.member_joined')).toEqual(['chat_type']);
      expect(routeFilterFields('nonexistent.event')).toBeNull();
    });
  });

  describe('择优', () => {
    it('多条命中时优先级高的先选，同优先级按 order', () => {
      const hit = matchBinding([
        binding({ id: 'a', priority: 0, order: 0 }),
        binding({ id: 'b', priority: 10, order: 1 }),
      ], person);
      expect(hit?.binding.id).toBe('b');
    });

    it('优先级相同时 order 小的先选', () => {
      const hit = matchBinding([
        binding({ id: 'a', priority: 0, order: 1 }),
        binding({ id: 'b', priority: 0, order: 0 }),
      ], person);
      expect(hit?.binding.id).toBe('b');
    });

    it('停用的规则不参与匹配', () => {
      const hit = matchBinding([
        binding({ id: 'a', enabled: false, order: 0 }),
        binding({ id: 'b', order: 1 }),
      ], person);
      expect(hit?.binding.id).toBe('b');
    });
  });

  describe('虚拟字段（对齐 LangBot _augment_event_data）', () => {
    it('从 message_chain 推导 message_text / message_element_types / is_at_bot', () => {
      const data = buildEventData({
        chatType: 'person', isAtBot: false, botAccountId: 'bot-1',
        messageChain: [
          { type: 'At', target: 'bot-1' },
          { type: 'Plain', text: '查' },
          { type: 'Plain', text: '运力' },
          { type: 'Image', url: 'x' },
        ],
        group: null,
      });
      expect(data.message_text).toBe('查运力');
      expect(data.message_element_types).toEqual(['At', 'Plain', 'Plain', 'Image']);
      expect(data.is_at_bot).toBe(true);
      expect(data.chat_type).toBe('person');
    });

    it('group 存在时 chat_type 由 group 推导，不直接取 chatType', () => {
      const data = buildEventData({ chatType: 'person', isAtBot: false, group: { id: 'g1' } });
      expect(data.chat_type).toBe('group');
    });

    it('没有 message_chain 时回退到归一化字段，不伪造消息链', () => {
      const data = buildEventData({ ...person, text: '你好', elementTypes: ['Image'] });
      expect(data.message_text).toBe('你好');
      expect(data.message_element_types).toEqual(['Image']);
      expect(data.is_at_bot).toBe(false);
      expect(data.message_chain).toBeUndefined();
    });
  });

  describe('会话上下文', () => {
    it('群聊（conversationType=2）与 @ 机器人都能识别', () => {
      const ctx = chatContextOf('@机器人 查运力', '2');
      expect(ctx.chatType).toBe('group');
      expect(ctx.isAtBot).toBe(true);
      // 消息文本不含 @提及（LangBot 里 At 是独立的消息链元素）。
      expect(ctx.text).toBe('查运力');
    });

    it('显式 isAtBot 优先于文本 @ 推断', () => {
      const ctx = chatContextOf('@机器人 查运力', '2', { isAtBot: false });
      expect(ctx.isAtBot).toBe(false);
    });

    it('从 message_chain + botAccountId 推导 isAtBot', () => {
      const ctx = chatContextOf('查运力', '2', {
        botAccountId: 'bot-1',
        messageChain: [{ type: 'At', target: 'bot-1' }, { type: 'Plain', text: '查运力' }],
      });
      expect(ctx.isAtBot).toBe(true);
      expect(ctx.messageChain).toHaveLength(2);
    });

    it('单聊默认私聊', () => {
      const ctx = chatContextOf('你好', '1');
      expect(ctx.chatType).toBe('person');
      expect(ctx.isAtBot).toBe(false);
      expect(ctx.text).toBe('你好');
    });

    it('按消息类型推断消息元素类型（LangBot 的 message_element_types）', () => {
      const img = chatContextOf('图片', '1', { msgType: 'image' });
      expect(img.elementTypes).toEqual(['Image']);
      const at = chatContextOf('@机器人 查运力', '2', { msgType: 'text' });
      expect(at.elementTypes).toEqual(['At']);
      const plain = chatContextOf('你好', '1', { msgType: 'text' });
      expect(plain.elementTypes).toBeUndefined();
    });
  });
});
