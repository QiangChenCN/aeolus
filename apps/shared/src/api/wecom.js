import { request } from './request.js';

function j(data) {
  return { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data || {}) };
}

/* ============ 企业微信 CLI 集成（系统设置 → 三方集成 → 企业微信） ============ */

export function wecomConfig() { return request('/wecom/config'); }
export function saveWecomConfig(data) { return request('/wecom/config', j(data)); }

export function wecomStatus() { return request('/wecom/status'); }
export function wecomVersion() { return request('/wecom/version'); }
/* 版本检查 / 异步升级（npm install -g @wecom/cli@latest） */
export function wecomUpdateCheck() { return request('/wecom/update/check'); }
export function wecomUpdateStatus() { return request('/wecom/update/status'); }
export function wecomUpdateStart() { return request('/wecom/update/start', { method: 'POST' }); }
/** 一键安装 CLI（未检测到 wecom-cli 时使用） */
export function wecomInstall() { return request('/wecom/install', { method: 'POST' }); }
export function wecomSchema(name) {
  return request('/wecom/schema' + (name ? '?name=' + encodeURIComponent(name) : ''));
}
/** {service, method, json?}：method 支持点号/空格分隔的嵌套资源路径 */
export function wecomInvoke(data) { return request('/wecom/invoke', j(data)); }

export function wecomAuthInit() { return request('/wecom/auth/init', { method: 'POST' }); }
export function wecomAuthCancel() { return request('/wecom/auth/cancel', { method: 'POST' }); }
export function wecomQrcode() { return request('/wecom/auth/qrcode'); }
export function wecomAuthLog() { return request('/wecom/auth/log'); }
