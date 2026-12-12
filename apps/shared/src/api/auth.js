import { request } from './request.js';

// 登录/登出不再由前端存令牌：后端在 signin 响应里 Set-Cookie(wb_token, HttpOnly)，
// 后续同源请求由浏览器自动携带；logout 由后端清 Cookie。
export async function signin(username, password, remember = false) {
  return request('/auth/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password, remember }),
  });
}

export async function signout() {
  return request('/auth/logout', { method: 'POST' });
}

// 更新个人头像（data URI 形式），仅能修改当前登录用户自己。
export async function updateAvatar(avatar) {
  return request('/auth/avatar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ avatar }),
  });
}

// 更新个人资料（姓名 / 手机号），仅能修改当前登录用户自己。
export async function updateProfile(profile) {
  return request('/auth/profile', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
}

export async function me() {
  return request('/auth/me');
}

// 钉钉登录相关（JSAPI 免登 / OAuth2 网页登录 / 绑定）
export async function dingtalkConfig(params = '') {
  return request('/auth/dingtalk/config' + (params ? '?' + params : ''));
}
// 个人中心发起钉钉绑定：需已登录，返回 OAuth 授权地址（回调复用登录的回调端点）。
// view=mobile 时回调结果送回移动端「我」页。
export async function dingtalkBindUrl(view = '') {
  return request('/auth/dingtalk/bind-url' + (view ? '?view=' + encodeURIComponent(view) : ''));
}
export async function dingtalkJsapi(authCode) {
  return request('/auth/dingtalk/jsapi', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ authCode }),
  });
}
// bindToken 是服务端经钉钉验证后签发的一次性凭证；不再由前端传 unionid
export async function dingtalkBind(username, bindToken) {
  return request('/auth/dingtalk/bind', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, bindToken }),
  });
}

// 待绑定凭证暂存：OAuth/JSAPI 验证通过后签发，供「账密登录成功」或「改完初始密码」后
// 跨页面完成绑定。后端凭证 10 分钟过期，这里同步设 10 分钟；sessionStorage 让刷新页面
// 也不丢（小程序等无 sessionStorage 的环境降级为仅本次页面内内存态）。
const DT_PENDING_BIND_KEY = 'wb_dt_pending_bind';
const DT_PENDING_BIND_TTL = 10 * 60 * 1000;

export function setPendingDingtalkBind(bindToken, name = '') {
  if (!bindToken) return;
  try {
    sessionStorage.setItem(DT_PENDING_BIND_KEY, JSON.stringify({
      bindToken,
      name: name || '',
      exp: Date.now() + DT_PENDING_BIND_TTL,
    }));
  } catch { /* 无 sessionStorage：useDingtalkLogin 内存态仍可用 */ }
}

export function getPendingDingtalkBind() {
  try {
    const raw = sessionStorage.getItem(DT_PENDING_BIND_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw);
    if (!rec || !rec.bindToken || !rec.exp || rec.exp <= Date.now()) {
      sessionStorage.removeItem(DT_PENDING_BIND_KEY);
      return null;
    }
    return rec;
  } catch { return null; }
}

export function clearPendingDingtalkBind() {
  try { sessionStorage.removeItem(DT_PENDING_BIND_KEY); } catch { /* ignore */ }
}

/**
 * 用当前会话完成钉钉绑定，返回结构化结果（不静默吞失败）。
 * HTTP 200 + {ok:false} 是后端的常规失败形态，必须显式检查 ok。
 * 凭证无效/过期/已使用就清掉本地暂存，避免后续反复触发同一个失败。
 * bindToken 可显式传入（内存态，如小程序无 sessionStorage 时）；否则从 sessionStorage 读。
 */
export async function finishDingtalkBind(bindToken = '') {
  const pending = getPendingDingtalkBind();
  const token = bindToken || (pending && pending.bindToken);
  if (!token) return { ok: false, bound: false, skipped: true, error: '钉钉授权凭证已过期，请重新扫码发起' };
  let r;
  try {
    r = await dingtalkBind(undefined, token);
  } catch (e) {
    return { ok: false, bound: false, error: (e && e.message) || '绑定请求失败' };
  }
  if (r && r.ok) {
    clearPendingDingtalkBind();
    return { ok: true, bound: true, name: (pending && pending.name) || '' };
  }
  const error = (r && r.error) || '绑定失败';
  if (/无效|过期|已使用/.test(error)) clearPendingDingtalkBind();
  return { ok: false, bound: false, error };
}

// 管理员解除指定账号的钉钉绑定（账号管理页仍保留此兜底手段）。
export async function dingtalkUnbind(username) {
  return request('/admin/user/dingtalk-unbind', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
}

// 用户自助解绑当前账号：后端只认会话用户，不接受 username。
export async function dingtalkUnbindSelf() {
  return request('/auth/dingtalk/unbind', {
    method: 'POST',
  });
}
