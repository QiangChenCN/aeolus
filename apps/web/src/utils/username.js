import { pinyin } from 'pinyin-pro';

/**
 * 中文姓名 → 用户名。
 *
 * 生成结果遵守后端 addUser 的命名约束（apps/api/src/modules/auth/auth.service.ts）：
 * 非空、不含空格与 / \；这里进一步收敛为纯 ASCII 小写字母数字，避免登录/链接场景的歧义。
 *
 * 拼音转换采用 pinyin-pro 的姓氏模式（主流最优实践）：
 * - mode: 'surname' + surname: 'head'：首字优先按姓氏读音，正确处理多音字姓氏
 *   （曾 zeng / 查 zha / 解 xie / 单 shan / 朴 piao / 区 ou / 仇 qiu …）；
 * - 复姓（欧阳/司马/上官/诸葛/万俟/尉迟…）按词库逐字给出正确读音；
 * - 名字中的多音字由 pinyin-pro 词库按上下文消歧（重庆 chongqing、银行 yinhang…）。
 *
 * 边界处理：
 * - trim 去掉首尾空白（含全角空格），分段过滤掉空格与标点；
 * - 非中文的字母数字（英文名/缩写）按原顺序保留，统一小写；
 * - ü 转 v，保证纯 ASCII 输出。
 */
export function nameToUsername(name) {
  const raw = String(name ?? '').trim();
  if (!raw) return '';
  const segments = pinyin(raw, {
    toneType: 'none',
    type: 'array',
    mode: 'surname',
    surname: 'head',
    v: true,
  });
  return segments
    .filter((s) => /^[A-Za-z0-9]+$/.test(s))
    .join('')
    .toLowerCase();
}
