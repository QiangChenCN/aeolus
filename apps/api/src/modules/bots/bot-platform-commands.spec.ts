import {
  DISCORD_COMMAND_CAPABILITY,
  TELEGRAM_COMMAND_CAPABILITY,
  buildCommandPlan,
  commandNameMatches,
  platformCommandCapability,
} from './bot-platform-commands.js';
import { DEFAULT_COMMAND_SETTINGS, type BotCommandSettings } from './bot-console.types.js';

/**
 * 平台命令注册（对齐 LangBot 的 pkg/platform/command_registration.py）。
 *
 * 覆盖：能力查询、命令名规则、命令计划的判定口径（名字 / 描述 / 条数 / 不可用）。
 */
function settings(patch: Partial<BotCommandSettings> = {}): BotCommandSettings {
  return { ...DEFAULT_COMMAND_SETTINGS, builtin: {}, ...patch } as BotCommandSettings;
}

describe('平台命令注册', () => {
  describe('能力', () => {
    it('只有 Telegram / Discord 声明了能力', () => {
      expect(platformCommandCapability('telegram-omni')).toEqual(TELEGRAM_COMMAND_CAPABILITY);
      expect(platformCommandCapability('discord-omni')).toEqual(DISCORD_COMMAND_CAPABILITY);
      expect(platformCommandCapability('dingtalk')).toBeNull();
      expect(platformCommandCapability('telegram-legacy')).toBeNull();
      expect(platformCommandCapability('')).toBeNull();
    });

    it('能力参数与 LangBot 一致', () => {
      expect(TELEGRAM_COMMAND_CAPABILITY.max_commands).toBe(100);
      expect(TELEGRAM_COMMAND_CAPABILITY.name_pattern).toBe('[a-z0-9_]{1,32}');
      expect(TELEGRAM_COMMAND_CAPABILITY.description_max_length).toBe(256);
      expect(DISCORD_COMMAND_CAPABILITY.description_max_length).toBe(100);
      expect(DISCORD_COMMAND_CAPABILITY.lowercase).toBe(true);
    });
  });

  describe('命令名规则', () => {
    it('Telegram 只认小写字母、数字与下划线', () => {
      expect(commandNameMatches('help', '[a-z0-9_]{1,32}')).toBe(true);
      expect(commandNameMatches('Help', '[a-z0-9_]{1,32}')).toBe(false);
      expect(commandNameMatches('a-b', '[a-z0-9_]{1,32}')).toBe(false);
      expect(commandNameMatches('a'.repeat(33), '[a-z0-9_]{1,32}')).toBe(false);
    });

    it('Discord 允许 Unicode 字母', () => {
      const pattern = DISCORD_COMMAND_CAPABILITY.name_pattern;
      expect(commandNameMatches('帮助', pattern)).toBe(true);
      expect(commandNameMatches('help', pattern)).toBe(true);
    });
  });

  describe('命令计划', () => {
    it('只有权限为「所有人」的命令进入可用列表', () => {
      const plan = buildCommandPlan(
        settings({ builtin: { model: { enabled: true, permission: 'admins' } } }),
        TELEGRAM_COMMAND_CAPABILITY,
      );
      const names = plan.available.map((a) => a.name);
      expect(names).toContain('help');
      expect(names).not.toContain('model');
    });

    it('选中的命令进入待注册列表', () => {
      const plan = buildCommandPlan(
        settings({ platform_commands: { enabled: true, selected: ['help'] } }),
        TELEGRAM_COMMAND_CAPABILITY,
      );
      expect(plan.commands.map((c) => c.name)).toEqual(['help']);
      expect(plan.rejected).toHaveLength(0);
    });

    it('注册总开关关闭时不产生待注册命令', () => {
      const plan = buildCommandPlan(
        settings({ platform_commands: { enabled: false, selected: ['help'] } }),
        TELEGRAM_COMMAND_CAPABILITY,
      );
      expect(plan.commands).toHaveLength(0);
      // 但可用列表与被拒原因仍然算得出来
      expect(plan.available.length).toBeGreaterThan(0);
    });

    it('命令总开关关闭时不产生待注册命令', () => {
      const plan = buildCommandPlan(
        settings({ enabled: false, platform_commands: { enabled: true, selected: ['help'] } }),
        TELEGRAM_COMMAND_CAPABILITY,
      );
      expect(plan.commands).toHaveLength(0);
    });

    it('选中的命令不可用时给出 unavailable', () => {
      const plan = buildCommandPlan(
        settings({ platform_commands: { enabled: true, selected: ['nosuch'] } }),
        TELEGRAM_COMMAND_CAPABILITY,
      );
      expect(plan.rejected).toEqual([{ name: 'nosuch', reason: 'unavailable' }]);
    });

    it('描述过长时给出 invalid_description', () => {
      const plan = buildCommandPlan(settings(), TELEGRAM_COMMAND_CAPABILITY);
      // 内置命令描述都很短，这里用超长描述构造
      const longPlan = buildCommandPlan(
        settings({ builtin: { help: { enabled: true, permission: 'everyone' } } }),
        { ...TELEGRAM_COMMAND_CAPABILITY, description_max_length: 1 },
      );
      expect(longPlan.available.find((a) => a.name === 'help')?.reason).toBe('invalid_description');
      expect(plan.capability).toEqual(TELEGRAM_COMMAND_CAPABILITY);
    });

    it('命令名不合规时给出 invalid_name', () => {
      // Discord 要求全小写；把命令名改成大写后应被拒
      const plan = buildCommandPlan(
        settings({ builtin: { help: { enabled: true, permission: 'everyone' } } }),
        { ...TELEGRAM_COMMAND_CAPABILITY, name_pattern: '^[A-Z]+$', lowercase: true },
      );
      expect(plan.available.find((a) => a.name === 'help')?.reason).toBe('invalid_name');
    });

    it('超出平台命令数量上限时给出 command_limit', () => {
      const plan = buildCommandPlan(
        settings({ platform_commands: { enabled: true, selected: ['help', 'new'] } }),
        { ...TELEGRAM_COMMAND_CAPABILITY, max_commands: 1 },
      );
      expect(plan.commands).toHaveLength(1);
      expect(plan.rejected).toEqual([{ name: 'new', reason: 'command_limit' }]);
    });

    it('没有平台能力时全部命令按名字不合规处理', () => {
      const plan = buildCommandPlan(settings(), null);
      expect(plan.available.every((a) => a.reason === 'invalid_name')).toBe(true);
      expect(plan.capability).toBeNull();
    });
  });
});
