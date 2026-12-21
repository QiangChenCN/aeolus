import { Injectable } from '@nestjs/common';
import { randomBytes, randomInt } from 'node:crypto';

/**
 * 登录图形验证码（防撞库 / 防脚本爆破）。
 *
 * 触发策略：同一「来源 IP + 账号」在窗口内连续失败达到阈值后，后续登录必须带验证码。
 * 它与「账号锁定」是两道闸：验证码拦在锁定之前（避免脚本把账号锁死形成 DoS），
 * 锁定负责兜住定向爆破。
 *
 * 图形用 SVG 现画（数字 + 干扰线 + 噪点）：不引第三方验证码库，也不依赖 canvas，
 * 前端直接把 SVG 当图片渲染即可；答案只存服务端内存，校验后立即消费（一次性）。
 */

interface CaptchaItem {
  answer: string;
  expiresAt: number;
  ip: string;
}

const CAPTCHA_TTL_MS = 120_000; // 2 分钟
const MAX_ITEMS = 500; // 防止内存被刷爆：超出即清最旧的

@Injectable()
export class CaptchaService {
  private items = new Map<string, CaptchaItem>();

  /** 发放一个验证码：返回 id 与可直接渲染的 SVG。 */
  issue(ip = ''): { id: string; svg: string; expiresAt: number } {
    const answer = String(randomInt(0, 10000)).padStart(4, '0');
    const id = randomBytes(12).toString('hex');
    const expiresAt = Date.now() + CAPTCHA_TTL_MS;
    if (this.items.size >= MAX_ITEMS) {
      const oldest = [...this.items.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0];
      if (oldest) this.items.delete(oldest[0]);
    }
    this.items.set(id, { answer, expiresAt, ip: String(ip || '') });
    return { id, svg: this.renderSvg(answer), expiresAt };
  }

  /**
   * 校验验证码：一次性消费。
   * 允许同一 IP 的会话连续验证（用户换 IP 重试的兜底），但 IP 绑定的意义有限，
   * 真正拦住自动化的是「一次性 + 短 TTL + 失败计数」。
   */
  verify(id: string, answer: string, ip = ''): boolean {
    const key = String(id || '');
    const item = this.items.get(key);
    if (!item) return false;
    this.items.delete(key); // 无论对错都消费，避免暴力试答案
    if (item.expiresAt < Date.now()) return false;
    const given = String(answer || '').trim();
    if (given.length !== item.answer.length) return false;
    // 恒定时间比较，避免按字符前缀试探
    let diff = 0;
    for (let i = 0; i < item.answer.length; i++) diff |= item.answer.charCodeAt(i) ^ given.charCodeAt(i);
    return diff === 0;
  }

  /** 画一张带干扰的 SVG：数字 + 随机颜色线条 + 噪点。 */
  private renderSvg(answer: string): string {
    const w = 120;
    const h = 40;
    const colors = ['#1f2d3d', '#2b6cb0', '#b7791f', '#2f855a', '#805ad5'];
    let body = '';
    for (let i = 0; i < answer.length; i++) {
      const x = 14 + i * 26 + randomInt(-3, 4);
      const y = 27 + randomInt(-3, 4);
      const rot = randomInt(-18, 19);
      const color = colors[randomInt(0, colors.length)];
      body += `<text x="${x}" y="${y}" font-family="monospace" font-size="24" font-weight="700" fill="${color}" transform="rotate(${rot} ${x} ${y})">${answer[i]}</text>`;
    }
    for (let i = 0; i < 4; i++) {
      const x1 = randomInt(0, w);
      const y1 = randomInt(0, h);
      const x2 = randomInt(0, w);
      const y2 = randomInt(0, h);
      const color = colors[randomInt(0, colors.length)];
      body += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="1" opacity="0.5"/>`;
    }
    for (let i = 0; i < 40; i++) {
      const x = randomInt(0, w);
      const y = randomInt(0, h);
      body += `<circle cx="${x}" cy="${y}" r="0.8" fill="#999" opacity="0.6"/>`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#f7f8fa"/>${body}</svg>`;
  }
}
