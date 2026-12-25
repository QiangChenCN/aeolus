import { BotRegistryService } from './bot-registry.service.js';
import { normalizeChannelType } from './bot-config.service.js';
import { listChannelManifests, isChannelType } from './channel-manifest.js';
import { LANGBOT_PLATFORMS } from './langbot-adapters.generated.js';

/** 多渠道安全闸门回归：老数据兼容 + 跨渠道绑定必须被拦截。 */
describe('渠道安全校验', () => {
  it('normalizeChannelType 兼容历史空值为钉钉', () => {
    expect(normalizeChannelType(undefined)).toBe('dingtalk');
    expect(normalizeChannelType('')).toBe('dingtalk');
    expect(normalizeChannelType('  ')).toBe('dingtalk');
    expect(normalizeChannelType(' wecom ')).toBe('wecom');
    expect(normalizeChannelType('dingtalk-omni')).toBe('dingtalk');
    expect(normalizeChannelType('wecombot-omni')).toBe('wecom');
    expect(normalizeChannelType('lark')).toBe('lark-omni');
  });

  it('新建选择器包含 LangBot 全部适配目录，其中 3 条有真实网关', () => {
    const selectable = listChannelManifests().filter((m) => m.selectable !== false);
    // 目录条数随上游演进（字段与平台由生成器产出），这里与生成结果对齐，不写死数字。
    // 原生渠道承载的平台（钉钉 / 企微 / 个人微信）不在目录里单列，由本项目的原生渠道代表。
    const generated = Object.values(LANGBOT_PLATFORMS).filter((d) => !d.nativeCovered).length;
    expect(selectable).toHaveLength(generated + 3);
    expect(selectable.filter((m) => m.supported)).toHaveLength(3);
    expect(selectable.find((m) => m.type === 'lark-omni')?.credentialFields.length).toBeGreaterThan(0);
    expect(selectable.find((m) => m.type === 'weixin')?.categories).toContain('popular');
    expect(selectable.find((m) => m.type === 'wechatpad')?.categories).toContain('china');
    expect(selectable.every((m) => !!m.icon)).toBe(true);
  });

  it('个人微信走原生渠道：type=weixin，别名保留上游的 openclaw-weixin', () => {
    const all = listChannelManifests();
    const weixin = all.find((m) => m.type === 'weixin');
    expect(weixin).toBeTruthy();
    expect(weixin?.supported).toBe(true);
    expect(weixin?.selectable).toBe(true);
    // 上游平台名仍可解析（存量配置按 openclaw-weixin 投递时归到同一渠道）。
    expect(normalizeChannelType('openclaw-weixin')).toBe('weixin');
    // 扫码入口字段保留（前端据此渲染扫码按钮）；未实现的语音方式剔除。
    expect(weixin?.credentialFields.map((f) => f.key)).toContain('qr-login');
    expect(weixin?.credentialFields.map((f) => f.key)).toContain('token');
    expect(weixin?.credentialFields.map((f) => f.key)).not.toContain('voice_delivery');
    // 上游平台不在目录里单列，避免下拉出现两条同名渠道。
    expect(all.filter((m) => m.type === 'openclaw-weixin')).toHaveLength(0);
  });

  it('旧版适配器单列一条，并标出过时', () => {
    const all = listChannelManifests();
    const legacy = all.filter((m) => m.legacy);
    expect(legacy.length).toBeGreaterThan(0);
    // 上游旧版适配器另起类型名（*-legacy），旧名同时是新版的兼容别名，两版不能互相遮蔽；
    // 本项目自己的历史渠道（feishu）保留原 type，同样不得与新版条目撞名。
    expect(legacy.filter((m) => m.type !== 'feishu').every((m) => m.type.endsWith('-legacy'))).toBe(true);
    expect(legacy.some((m) => m.type === 'lark-legacy')).toBe(true);
    // 本项目历史渠道也标成旧版：配置页下拉据此把它归入「旧版适配器」分组并打「过时」标记
    expect(legacy.some((m) => m.type === 'feishu' && m.selectable === false)).toBe(true);
    // 旧版条目的 type 不得被别的条目当别名认领，否则渠道查找会命中错对象
    expect(all.every((m) => !legacy.some((l) => l !== m && (m.aliases || []).includes(l.type)))).toBe(true);
    // 存量配置按旧名投递时仍解析到新版适配器
    expect(normalizeChannelType('lark')).toBe('lark-omni');
  });

  it('上游旧名大小写不一致时也能解析（LINE 是大写）', () => {
    // 上游 sources/line.yaml 的平台名是大写 'LINE'，渠道查找大小写敏感：
    // 不认领这个名字，adapter='LINE' 的存量配置会被 DTO 的 @IsIn(CHANNEL_TYPES) 直接拒掉。
    expect(isChannelType('LINE')).toBe(true);
    expect(normalizeChannelType('LINE')).toBe('line-omni');
    expect(normalizeChannelType('line')).toBe('line-omni');
  });

  it('原生渠道的平台能力取自 LangBot manifest', () => {
    const all = listChannelManifests();
    const dingtalk = all.find((m) => m.type === 'dingtalk');
    // 钉钉 manifest 声明 8 个支持事件：路由规则的事件选择器据此渲染
    expect(dingtalk?.supportedEvents).toHaveLength(8);
    expect(dingtalk?.supportedEvents).toContain('dingtalk.card_action');
    // 凭据字段与 LangBot 一致：没有「机器人代码」这一项
    expect(dingtalk?.credentialFields.map((f) => f.key)).toEqual([
      'one-click-create', 'clientId', 'secret', 'aiCardTyping',
    ]);
    expect(dingtalk?.credentialFields.map((f) => f.key)).not.toContain('robot_code');
    // 主动消息能力取自 LangBot proactive.py（钉钉 level=yes + 两条中文说明）。
    expect(dingtalk?.proactive?.level).toBe('yes');
    expect(dingtalk?.proactive?.notes).toContain('机器人需要已安装到组织并开启单聊能力。');
    expect(dingtalk?.proactive?.notes).toContain('群自定义机器人（Webhook）：每分钟最多 20 条，超出后限流 10 分钟。');
    const wecom = all.find((m) => m.type === 'wecom');
    expect(wecom?.supportedEvents).toHaveLength(6);
  });

  it('channelMismatch 拦截跨渠道绑定，放行同渠道与未知凭据', () => {
    const bot = {
      botId: 'std-achievement',
      type: 'dingtalk',
      displayName: '运力达成查询',
      check: async () => ({ ok: true }),
      diag: async () => ({}),
      onMessage: async () => undefined,
    };
    const manifest = {
      getEnabled: () => true,
      getCredentialsRef: () => undefined,
      getQueryTimeout: () => 60,
      getDefaultQueryTimeout: () => 60,
    };
    const groups: Record<string, { type?: string }> = {
      ding: { type: 'dingtalk' },
      legacy: {}, // 老数据无 type → 归一为 dingtalk
      wc: { type: 'wecom' },
      fs: { type: 'feishu' },
    };
    const cfg = { getGroup: (id: string) => groups[id] || null };
    const registry = new BotRegistryService([bot] as any, manifest as any, cfg as any, {} as any);

    expect(registry.channelMismatch(bot as any, 'ding')).toBe(false);
    expect(registry.channelMismatch(bot as any, 'legacy')).toBe(false);
    expect(registry.channelMismatch(bot as any, 'wc')).toBe(true);
    expect(registry.channelMismatch(bot as any, 'fs')).toBe(true);
    // 凭据不存在时不拦截，由网关侧标记 missingCredential
    expect(registry.channelMismatch(bot as any, 'missing')).toBe(false);
  });

  it('typingEnabledForRef 只按凭据分组与渠道能力判定，与实例清单无关', () => {
    const groups: Record<string, { type?: string; aiCardTyping?: boolean }> = {
      ding: { type: 'dingtalk' },
      dingOff: { type: 'dingtalk', aiCardTyping: false },
      wc: { type: 'wecom', aiCardTyping: true },
    };
    const cfg = { getGroup: (id: string) => groups[id] || null };
    // 空实例清单 + 空 manifest：证明判定不再遍历 bot 或读取实例覆盖。
    const registry = new BotRegistryService([] as any, {} as any, cfg as any, {} as any);
    expect(registry.typingEnabledForRef('ding')).toBe(true);
    expect(registry.typingEnabledForRef('dingOff')).toBe(false);
    expect(registry.typingEnabledForRef('wc')).toBe(false);
    expect(registry.typingEnabledForRef('missing')).toBe(false);
  });
});
