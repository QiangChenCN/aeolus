import { describe, it, expect } from 'vitest';
import {
  PLATFORM_COMMAND_REJECT_LABELS,
  hasSlashPrefix,
  platformCommandRejectLabel,
  toggleSelected,
} from '../../src/features/bot-console/platform-commands.js';

/**
 * 平台命令注册（对齐 LangBot 的 PlatformCommandRegistration）。
 *
 * 覆盖：勾选切换、拒绝原因文案、前缀警告判定。
 */
describe('平台命令注册', () => {
  it('勾上命令就追加，取消就从列表里去掉', () => {
    expect(toggleSelected(['help'], 'new', true)).toEqual(['help', 'new']);
    expect(toggleSelected(['help', 'new'], 'help', false)).toEqual(['new']);
  });

  it('重复勾选不会产生重复项', () => {
    expect(toggleSelected(['help'], 'help', true)).toEqual(['help']);
  });

  it('空列表也能勾选', () => {
    expect(toggleSelected([], 'help', true)).toEqual(['help']);
    expect(toggleSelected(undefined, 'help', true)).toEqual(['help']);
  });

  it('前缀里有 / 才算配了斜杠前缀', () => {
    expect(hasSlashPrefix(['/'])).toBe(true);
    expect(hasSlashPrefix(['/', '!'])).toBe(true);
    expect(hasSlashPrefix(['!'])).toBe(false);
    expect(hasSlashPrefix([])).toBe(false);
    expect(hasSlashPrefix(undefined)).toBe(false);
  });

  it('拒绝原因有中文文案，未知原因回退成原始值', () => {
    expect(platformCommandRejectLabel('invalid_name')).toBe('命令名不符合规则');
    expect(platformCommandRejectLabel('command_limit')).toBe('超出平台命令数量限制');
    expect(platformCommandRejectLabel('unavailable')).toBe('命令不可用');
    expect(platformCommandRejectLabel('whatever')).toBe('whatever');
    expect(platformCommandRejectLabel('')).toBe('');
  });

  it('拒绝原因清单与 LangBot 一致', () => {
    expect(Object.keys(PLATFORM_COMMAND_REJECT_LABELS).sort()).toEqual([
      'command_limit',
      'invalid_description',
      'invalid_localized_description',
      'invalid_name',
      'unavailable',
    ]);
  });
});
