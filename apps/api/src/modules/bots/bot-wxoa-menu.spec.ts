import {
  MAX_TOP_BUTTONS, byteLength, menuFromSelfmenu, menuPublishable, normalizeCustomMenu,
  toWechatMenuBody, validateButton, validateCustomMenu,
} from './bot-wxoa-menu.js';

/**
 * 公众号自定义菜单（对齐 LangBot 的 platform/adapters/officialaccount/menu.py）。
 *
 * 覆盖四件事：结构归一、校验错误码、微信请求体、发布前置条件。
 */
describe('公众号自定义菜单', () => {
  const button = (over: Record<string, unknown> = {}) => ({
    id: 'b1', name: '官网', type: 'view', url: 'https://example.com', ...over,
  });

  it('归一化丢弃结构垃圾；数量上限留给发布时判定（与 LangBot 一致）', () => {
    const menu = normalizeCustomMenu({
      buttons: [
        { id: 'b1', name: '官网', type: 'view', url: 'https://example.com' },
        'not-an-object',
        { id: 'b2', name: 'x', type: 'view', url: 'https://e.com' },
        { id: 'b3', name: 'y', type: 'view', url: 'https://e.com' },
        { id: 'b4', name: 'z', type: 'view', url: 'https://e.com' },
      ],
    });
    // 4 个合法按钮 + 1 个垃圾项 → 存 4 个，数量超限在发布时报错
    expect(menu.buttons).toHaveLength(4);
    expect(menu.buttons.every((b) => typeof b.id === 'string' && b.id.length)).toBe(true);
    expect(menuPublishable(menu)).toBe(false);
    expect(menuPublishable({ buttons: menu.buttons.slice(0, MAX_TOP_BUTTONS) })).toBe(true);
  });

  it('归一化把未知类型回落成固定回复', () => {
    const menu = normalizeCustomMenu({ buttons: [{ id: 'b1', name: 'x', type: 'weird' }] });
    expect(menu.buttons[0].type).toBe('reply');
  });

  it('固定回复与 AI 按钮的 id 必须符合微信 key 规则，否则丢弃', () => {
    const menu = normalizeCustomMenu({
      buttons: [
        { id: 'bad id!', name: 'x', type: 'reply', text: 'hi' },
        { id: 'ok-1', name: 'y', type: 'ai', text: 'hi' },
      ],
    });
    expect(menu.buttons.map((b) => b.id)).toEqual(['ok-1']);
  });

  it('校验错误码与 LangBot 一致', () => {
    expect(validateButton({ name: '', type: 'view' } as never, 'top')).toContain('nameRequired');
    expect(validateButton({ name: 'x'.repeat(20), type: 'view' } as never, 'top')).toContain('nameTooLong');
    expect(validateButton({ name: 'ok', type: 'view' } as never, 'top')).toContain('urlInvalid');
    expect(validateButton({ name: 'ok', type: 'view', url: 'ftp://x' } as never, 'top')).toContain('urlInvalid');
    expect(validateButton({ name: 'ok', type: 'reply' } as never, 'top')).toContain('textRequired');
    expect(validateButton({ name: 'ok', type: 'event' } as never, 'top')).toContain('keyRequired');
    expect(validateButton({ name: 'ok', type: 'event', key: 'lb:x' } as never, 'top')).toContain('keyReserved');
    expect(validateButton({ name: 'ok', type: 'miniprogram' } as never, 'top')).toContain('appidRequired');
    expect(validateButton({ name: 'ok', type: 'group' } as never, 'top')).toContain('groupEmpty');
    expect(validateButton({ name: 'ok', type: 'unknown' } as never, 'top')).toContain('unsupported');
  });

  it('子菜单的名字长度上限更大（60 字节 vs 16 字节）', () => {
    const name = 'x'.repeat(20);
    expect(validateButton({ name, type: 'reply', text: 'hi' } as never, 'top')).toContain('nameTooLong');
    expect(validateButton({ name, type: 'reply', text: 'hi' } as never, 'sub')).not.toContain('nameTooLong');
    expect(byteLength('菜单')).toBe(6);
  });

  it('整份菜单的校验结果按按钮 id 归集', () => {
    const menu = normalizeCustomMenu({
      buttons: [
        { id: 'b1', name: '官网', type: 'view', url: 'https://example.com' },
        { id: 'b2', name: '', type: 'reply', text: '' },
      ],
    });
    const errors = validateCustomMenu(menu);
    expect(errors.b1).toBeUndefined();
    expect(errors.b2).toContain('nameRequired');
    expect(errors.b2).toContain('textRequired');
  });

  it('微信请求体：reply/ai 用 lb:r:/lb:a: 前缀的 click key', () => {
    const menu = normalizeCustomMenu({
      buttons: [
        { id: 'b1', name: '官网', type: 'view', url: 'https://example.com' },
        { id: 'b2', name: '价格', type: 'reply', text: '9.9' },
        { id: 'b3', name: '问 AI', type: 'ai', text: '介绍一下' },
        { id: 'b4', name: '订单', type: 'event', key: 'ORDER' },
      ],
    });
    const body = toWechatMenuBody(menu);
    expect(body.button[0]).toEqual({ type: 'view', name: '官网', url: 'https://example.com' });
    expect(body.button[1]).toEqual({ type: 'click', name: '价格', key: 'lb:r:b2' });
    expect(body.button[2]).toEqual({ type: 'click', name: '问 AI', key: 'lb:a:b3' });
    expect(body.button[3]).toEqual({ type: 'click', name: '订单', key: 'ORDER' });
  });

  it('子菜单在微信请求体里是 sub_button', () => {
    const menu = normalizeCustomMenu({
      buttons: [{
        id: 'g1', name: '更多', type: 'group',
        sub_buttons: [{ id: 's1', name: '价格', type: 'reply', text: '9.9' }],
      }],
    });
    const body = toWechatMenuBody(menu);
    expect(body.button[0].sub_button).toEqual([{ type: 'click', name: '价格', key: 'lb:r:s1' }]);
  });

  it('发布前置条件：没有按钮或存在错误码都不能发布', () => {
    expect(menuPublishable({ buttons: [] })).toBe(false);
    expect(menuPublishable(normalizeCustomMenu({
      buttons: [{ id: 'b1', name: '官网', type: 'view', url: 'https://example.com' }],
    }))).toBe(true);
    expect(menuPublishable(normalizeCustomMenu({
      buttons: [{ id: 'b1', name: '', type: 'view', url: 'https://example.com' }],
    }))).toBe(false);
  });

  describe('从微信拉回的菜单转换（对齐 LangBot 的 from_selfmenu）', () => {
    const selfmenu = {
      selfmenu_info: {
        button: [
          { name: '官网', type: 'view', url: 'https://example.com' },
          { name: '价格', type: 'text', value: '9.9 元' },
          { name: '下单', type: 'click', key: 'ORDER_QUERY' },
          { name: '本项目按钮', type: 'click', key: 'lb:r:b1' },
          { name: '小程序', type: 'miniprogram', appid: 'wx123', pagepath: 'pages/index', url: 'https://m.example.com' },
          { name: '图片消息', type: 'img', url: 'https://img.example.com' },
        ],
      },
    };

    it('view / text / click / miniprogram 各转成对应类型', () => {
      const { menu } = menuFromSelfmenu(selfmenu, () => 'id');
      const types = menu.buttons.map((b) => b.type);
      expect(types).toEqual([
        'view', 'reply', 'event', 'event', 'miniprogram', 'unsupported',
      ]);
      expect(menu.buttons[0].url).toBe('https://example.com');
      expect(menu.buttons[1].text).toBe('9.9 元');
      expect(menu.buttons[2].key).toBe('ORDER_QUERY');
      expect(menu.buttons[4].appid).toBe('wx123');
      expect(menu.buttons[4].pagepath).toBe('pages/index');
    });

    it('本项目发布过的 lb: 按钮给出「正文要重填」的提示', () => {
      const { warnings } = menuFromSelfmenu(selfmenu, () => 'id');
      expect(warnings.some((w) => w.includes('lb:r:b1'))).toBe(true);
    });

    it('不受支持的类型保留为占位并提示', () => {
      const { menu, warnings } = menuFromSelfmenu(selfmenu, () => 'id');
      const last = menu.buttons[menu.buttons.length - 1];
      expect(last.type).toBe('unsupported');
      expect(last.original_type).toBe('img');
      expect(warnings.some((w) => w.includes('不受支持'))).toBe(true);
    });

    it('带 sub_button 的按钮转成子菜单组', () => {
      const { menu } = menuFromSelfmenu({
        selfmenu_info: {
          button: [{
            name: '更多',
            sub_button: { list: [{ name: '价格', type: 'text', value: '9.9' }] },
          }],
        },
      }, () => 'id');
      expect(menu.buttons[0].type).toBe('group');
      expect(menu.buttons[0].sub_buttons?.[0].type).toBe('reply');
      expect(menu.buttons[0].sub_buttons?.[0].text).toBe('9.9');
    });

    it('空响应返回空菜单而不是报错', () => {
      expect(menuFromSelfmenu({}, () => 'id').menu).toEqual({ buttons: [] });
      expect(menuFromSelfmenu(null, () => 'id').menu).toEqual({ buttons: [] });
    });

    it('导入的占位按钮能被归一化保留，不会退化成固定回复', () => {
      const { menu } = menuFromSelfmenu(selfmenu, () => 'id');
      const normalized = normalizeCustomMenu(menu);
      expect(normalized.buttons[normalized.buttons.length - 1].type).toBe('unsupported');
      expect(normalized.buttons[normalized.buttons.length - 1].original_type).toBe('img');
    });
  });
});
