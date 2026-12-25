import {
  normalizeCommandSettings, normalizeEventBindings, normalizeEventFilters,
  findRouteConflicts,
} from './bot-config.normalize.js';

describe('Bot 配置归一化', () => {
  describe('normalizeCommandSettings', () => {
    it('缺省时补齐 LangBot 默认：启用、单个 / 前缀、群聊命令绕过响应规则', () => {
      const out = normalizeCommandSettings(undefined);
      expect(out.enabled).toBe(true);
      expect(out.prefixes).toEqual(['/']);
      expect(out.groupBypassRespondRules).toBe(true);
    });

    it('命令前缀去空白、去重、含空白字符的整条丢弃', () => {
      const out = normalizeCommandSettings({ prefixes: ['/', '!', '/', '  '] });
      expect(out.prefixes).toEqual(['/', '!']);
      // 含空白的命令前缀会让「前缀 + 命令名」的解析歧义，直接回落到默认。
      expect(normalizeCommandSettings({ prefixes: ['a b'] }).prefixes).toEqual(['/']);
    });

    it('不传的字段沿用旧值（编辑页只改一项不丢其它项）', () => {
      const prev = normalizeCommandSettings({
        enabled: false, prefixes: ['!'], denied_reply: 'notice',
      });
      const out = normalizeCommandSettings({ prefixes: ['?'] }, prev);
      expect(out.enabled).toBe(false);
      expect(out.denied_reply).toBe('notice');
      expect(out.prefixes).toEqual(['?']);
    });

    it('内置命令权限只接受 everyone / admins，非法值丢弃', () => {
      const out = normalizeCommandSettings({
        builtin: {
          help: { enabled: true, permission: 'everyone' },
          model: { enabled: false, permission: 'root' },
          status: { permission: 'admins' },
        },
      });
      expect(out.builtin).toEqual({
        help: { enabled: true, permission: 'everyone' },
        // 非法 permission 丢弃，但同一条的 enabled 保留（只改一项也要生效）。
        model: { enabled: false },
        status: { permission: 'admins' },
      });
    });

    it('插件命令权限键必须是 author/plugin/command 三段', () => {
      const out = normalizeCommandSettings({
        plugin_permissions: {
          'a/b/c': 'admins',
          'bad-key': 'admins',
          'x/y': 'everyone',
        },
      });
      expect(out.plugin_permissions).toEqual({ 'a/b/c': 'admins' });
    });

    it('注册到平台的命令列表去重且只保留字符串', () => {
      const out = normalizeCommandSettings({
        platform_commands: { enabled: true, selected: ['a', 'a', 1, 'b'] },
      });
      expect(out.platform_commands).toEqual({ enabled: true, selected: ['a', 'b'] });
    });
  });

  describe('normalizeEventFilters', () => {
    it('未知过滤字段丢弃', () => {
      expect(normalizeEventFilters([{ field: 'unknown_field', operator: 'eq', value: 'x' }])).toEqual([]);
    });

    it('该字段不支持的操作符回落到第一个支持的操作符', () => {
      const out = normalizeEventFilters([
        { field: 'is_at_bot', operator: 'contains', value: true },
      ]);
      expect(out).toEqual([{ field: 'is_at_bot', operator: 'eq', value: true }]);
    });

    it('值按字段类型归一：布尔 / 枚举 / 枚举多选 / 文本', () => {
      expect(normalizeEventFilters([{ field: 'is_at_bot', operator: 'eq', value: 'true' }])[0].value).toBe(true);
      expect(normalizeEventFilters([{ field: 'chat_type', operator: 'eq', value: 'group' }])[0].value).toBe('group');
      expect(normalizeEventFilters([{ field: 'chat_type', operator: 'eq', value: 'x' }])[0].value).toBe('person');
      expect(
        normalizeEventFilters([{ field: 'message_element_types', operator: 'contains', value: ['Image', 'At'] }])[0].value,
      ).toBe('Image,At');
      expect(normalizeEventFilters([{ field: 'message_text', operator: 'contains', value: 'hi' }])[0].value).toBe('hi');
    });
  });

  describe('normalizeEventBindings', () => {
    it('按 order 排序后重排 order', () => {
      const out = normalizeEventBindings([
        { id: 'b', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x', filters: [], enabled: true, order: 5 },
        { id: 'a', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x', filters: [], enabled: true, order: 1 },
      ]);
      expect(out.map((r) => r.id)).toEqual(['a', 'b']);
      expect(out.map((r) => r.order)).toEqual([0, 1]);
    });

    it('discard 目标清空 target_uuid；未知 target_type 回落 processor', () => {
      const out = normalizeEventBindings([
        { id: 'x', event_pattern: 'message.received', target_type: 'discard', target_uuid: 'u', filters: [], enabled: true },
        { id: 'y', event_pattern: 'message.received', target_type: 'weird', target_uuid: 'u', filters: [], enabled: true },
      ]);
      expect(out[0].target_uuid).toBe('');
      expect(out[1].target_type).toBe('processor');
    });

    it('缺 id 时补一个稳定 id', () => {
      const out = normalizeEventBindings([
        { event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x', filters: [], enabled: true },
      ]);
      expect(out[0].id).toBe('route-1');
    });
  });

  describe('findRouteConflicts', () => {
    it('条件完全相同的后一条被覆盖', () => {
      const out = normalizeEventBindings([
        {
          id: 'a', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x',
          filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }], enabled: true, order: 0,
        },
        {
          id: 'b', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x',
          filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }], enabled: true, order: 1,
        },
      ]);
      expect(findRouteConflicts(out)).toEqual([{ shadowed: 1, covers: 0 }]);
    });

    it('无条件规则覆盖同事件的后续规则', () => {
      const out = normalizeEventBindings([
        {
          id: 'catch-all', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x',
          filters: [], enabled: true, order: 0,
        },
        {
          id: 'b', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x',
          filters: [{ field: 'chat_type', operator: 'eq', value: 'group' }], enabled: true, order: 1,
        },
      ]);
      expect(findRouteConflicts(out)).toEqual([{ shadowed: 1, covers: 0 }]);
    });

    it('事件模式不覆盖不算冲突；停用的规则不参与', () => {
      const out = normalizeEventBindings([
        {
          id: 'a', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x',
          filters: [], enabled: false, order: 0,
        },
        {
          id: 'b', event_pattern: 'group.member_joined', target_type: 'processor', target_uuid: 'x',
          filters: [{ field: 'chat_type', operator: 'eq', value: 'person' }], enabled: true, order: 1,
        },
      ]);
      expect(findRouteConflicts(out)).toEqual([]);
    });

    it('优先级更高的规则即便靠后也是胜者', () => {
      const out = normalizeEventBindings([
        {
          id: 'a', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x',
          filters: [], enabled: true, order: 0,
        },
        {
          id: 'b', event_pattern: 'message.received', target_type: 'processor', target_uuid: 'x',
          filters: [], priority: 5, enabled: true, order: 1,
        },
      ]);
      expect(findRouteConflicts(out)).toEqual([{ shadowed: 0, covers: 1 }]);
    });
  });
});
