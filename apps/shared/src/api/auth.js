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

// 管理员为指定账号生成一次性定向绑定凭证；前端只拿 ticket，不接触 unionid。
export async function createDingtalkBindTicket(username) {
  return request('/admin/user/dingtalk-bind-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
}

// 钉钉内打开绑定链接后：ticket（管理员签发）+ authCode（钉钉验证）→ 服务端完成绑定。
export async function dingtalkBindByTicket(ticket, authCode) {
  return request('/auth/dingtalk/bind-ticket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ticket, authCode }),
  });
}

// 管理员解除指定账号的钉钉绑定。
export async function dingtalkUnbind(username) {
  return request('/admin/user/dingtalk-unbind', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
}
