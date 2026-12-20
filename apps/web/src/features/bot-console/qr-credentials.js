/**
 * 扫码登录成功后的凭据回填（纯函数）。
 *
 * 回填规则与后端契约一致：只认渠道清单（manifest）里 credentialFields
 * 声明过的键。上游若返回了清单没声明的键，这里不会写入配置，而是记入
 * skipped 交给调用方提示——静默丢弃会让「扫码成功但表单还是空的」这类
 * 问题无从排查。
 *
 * 键的落点：
 *   clientId    → adapter_config.clientId（内置槽位：AppID / AppKey / BotID）
 *   secret      → secret（内置槽位：AppSecret / Secret）
 *   aiCardTyping→ adapter_config.aiCardTyping（布尔开关）
 *   其余        → adapter_config.extra[key]（动态字段）
 */

/** 扫码成功后的回填结果。 */
export function applyQrCredentials(draft, credentials, fields) {
  const filled = [];
  const skipped = [];
  const declared = (fields || []).map((f) => f.key);

  for (const [key, value] of Object.entries(credentials || {})) {
    // 空值不覆盖已有配置
    if (!value) continue;
    // 清单没声明的键不写进配置，但要留痕
    if (!declared.includes(key)) {
      skipped.push(key);
      continue;
    }
    if (!draft.adapter_config) draft.adapter_config = {};
    if (key === 'clientId') draft.adapter_config.clientId = value;
    else if (key === 'secret') draft.secret = value;
    else if (key === 'aiCardTyping') draft.adapter_config.aiCardTyping = !!value;
    else {
      if (!draft.adapter_config.extra) draft.adapter_config.extra = {};
      draft.adapter_config.extra[key] = value;
    }
    filled.push(key);
  }

  return { filled, skipped };
}

/**
 * 回填到「扁平表单」（新建机器人面板用）。
 *
 * 新建面板的表单是扁平的：clientId / secret / extra 在同一层，
 * 不像详情页那样嵌在 adapter_config 里，所以单独一个入口。
 * 判定规则与 applyQrCredentials 一致：只认清单声明过的键。
 */
export function applyQrCredentialsFlat(form, credentials, fields) {
  const filled = [];
  const skipped = [];
  const declared = (fields || []).map((f) => f.key);

  for (const [key, value] of Object.entries(credentials || {})) {
    if (!value) continue;
    if (!declared.includes(key)) {
      skipped.push(key);
      continue;
    }
    if (key === 'clientId') form.clientId = value;
    else if (key === 'secret') form.secret = value;
    else if (key === 'aiCardTyping') form.aiCardTyping = !!value;
    else {
      if (!form.extra) form.extra = {};
      form.extra[key] = value;
    }
    filled.push(key);
  }

  return { filled, skipped };
}
