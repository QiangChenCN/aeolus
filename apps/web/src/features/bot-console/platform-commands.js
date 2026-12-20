/**
 * 平台命令注册（对齐 LangBot 的 PlatformCommandRegistration）。
 *
 * 能力（最多几条、命令名规则、描述长度）由后端按适配器给出——
 * LangBot 把能力写在适配器类里，本项目在产品层硬编码同一份，
 * 前端只负责展示与勾选。
 */

/** 命令被拒的原因 → 中文提示（对应 LangBot 的 bots.platformCommands.reasons.*）。 */
export const PLATFORM_COMMAND_REJECT_LABELS = {
  invalid_name: '命令名不符合规则',
  invalid_description: '描述为空或过长',
  invalid_localized_description: '多语言描述过长',
  command_limit: '超出平台命令数量限制',
  unavailable: '命令不可用',
};

/** 拒绝原因的中文提示；未知原因回退成原始值。 */
export function platformCommandRejectLabel(reason) {
  return PLATFORM_COMMAND_REJECT_LABELS[reason] || reason || '';
}

/**
 * 勾选/取消一个命令。
 *
 * 与 LangBot 的 onChange 一致：勾上就追加，取消就从列表里去掉。
 */
export function toggleSelected(selected, name, checked) {
  const list = Array.isArray(selected) ? selected : [];
  if (checked) {
    return list.includes(name) ? [...list] : [...list, name];
  }
  return list.filter((item) => item !== name);
}

/** 前缀里有没有「/」——Telegram 菜单命令靠它匹配（LangBot 的 prefixWarning）。 */
export function hasSlashPrefix(prefixes) {
  const list = Array.isArray(prefixes) ? prefixes : [];
  return list.some((p) => p === '/');
}
