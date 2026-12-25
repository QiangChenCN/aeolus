import { Injectable, Logger } from '@nestjs/common';
import { MinioService } from '../media/minio.service.js';
import { IncomingMessage, MessageElement } from './bot.interface.js';

/** 平台附件下载的字节上限（超过即放弃落库，避免一条消息拖垮网关）。 */
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
/** 单条消息最多落库的图片数（其余保留原始直链，不静默丢弃渲染信息）。 */
const MAX_IMAGES_PER_MESSAGE = 9;
/** 媒体对象在桶内的业务前缀。 */
const MEDIA_PREFIX = 'bot/media';
/**
 * 单条消息的附件落库总预算（毫秒）。
 *
 * 附件落库发生在分发之前，若平台图片服务器慢，不能把用户的查询一起拖住；
 * 超预算后剩余附件放弃落库（保留原始直链，渲染仍可见）。
 */
const ENRICH_BUDGET_MS = 6000;

/**
 * 附件落库的解密钩子：由调用方（渠道适配器）提供，本服务不关心具体协议。
 *
 * 返回 null 表示解不开——调用方据此保留原直链（降级，不阻断消息处理）。
 */
export type MediaDecryptor = (
  el: MessageElement,
  buffer: Buffer,
) => { buffer: Buffer; contentType?: string } | null;

/**
 * 按字节头嗅探图片类型。
 *
 * 加密下载的响应常带 application/octet-stream，不嗅探的话浏览器不会把
 * 图片当图片渲染（前端 <img> 会裂）。
 */
export function sniffImageContentType(buffer: Buffer): string | null {
  if (!buffer || !buffer.length) return null;
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 4 && buffer.subarray(1, 4).toString('ascii') === 'PNG') return 'image/png';
  if (buffer.length >= 3 && buffer.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif';
  if (buffer.length >= 2 && buffer.subarray(0, 2).toString('ascii') === 'BM') return 'image/bmp';
  if (
    buffer.length >= 12
    && buffer.subarray(0,  4).toString('ascii') === 'RIFF'
    && buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** enrich 的可选参数。 */
export interface BotMediaEnrichOptions {
  /** 加密媒体的解密器（企微长连接的媒体带 aeskey，需要平台 SDK 解密）。 */
  decrypt?: MediaDecryptor;
}

/**
 * 机器人媒体服务：把平台入站附件（图片/语音/文件）落到对象存储，
 * 并回填为对象键，使会话监控能渲染真实附件（对齐 LangBot 的 BotLog.images）。
 *
 * 为什么落库而不是直接存平台直链：
 *  1. 平台直链带鉴权/时效（钉钉图片直链会过期），历史日志回看会裂图；
 *  2. 直链会绕过本项目的域名与鉴权配置，部署到内网时前端拿不到图；
 *  3. 对象存储按内容哈希幂等，同一张图重复入站只存一份。
 *
 * 任何一步失败都只降级（保留原直链），绝不阻断消息处理——附件存不下
 * 不应该让用户的查询失败。
 */
@Injectable()
export class BotMediaService {
  private readonly logger = new Logger(BotMediaService.name);

  constructor(private readonly minio: MinioService) {}

  /**
   * 遍历入站元素链，把可落库的媒体下载并上传，回填对象键。
   *
   * 同时维护 msg.images（仅图片键），对齐 LangBot BotLog.images 的口径：
   * 日志面板按这个列表渲染缩略图。
   */
  async enrich(msg: IncomingMessage, options?: BotMediaEnrichOptions): Promise<void> {
    const elements = msg.elements || [];
    if (!elements.length) return;

    const deadline = Date.now() + ENRICH_BUDGET_MS;
    const images: string[] = [];
    let imageCount = 0;

    for (const el of elements) {
      if (!el.url) continue;
      if (Date.now() > deadline) {
        this.logger.warn('附件落库超出时间预算，剩余附件保留原始直链');
        break;
      }
      if (el.type === 'Image') {
        if (imageCount >= MAX_IMAGES_PER_MESSAGE) continue;
        imageCount += 1;
        const key = await this.persist(el.url, 'image', undefined, el, options?.decrypt);
        if (key) {
          el.key = key;
          images.push(key);
        }
      } else if (el.type === 'Voice' || el.type === 'File') {
        const key = await this.persist(
          el.url, el.type === 'Voice' ? 'voice' : 'file', el.name, el, options?.decrypt,
        );
        if (key) el.key = key;
      }
    }

    if (images.length) msg.images = images;
    // 解密密钥用完即弃：组件链会随消息落进会话表与诊断日志，
    // 留着解密密钥等于把平台附件的钥匙一起存下来。
    for (const el of elements) {
      if (el.aesKey) delete el.aesKey;
    }
  }

  /**
   * 下载远端附件并上传到对象存储，返回对象键。
   *
   * 失败返回 null（调用方据此保留原始直链），不抛异常。
   */
  async persist(
    url: string,
    kind: 'image' | 'voice' | 'file',
    name?: string,
    el?: MessageElement,
    decrypt?: MediaDecryptor,
  ): Promise<string | null> {
    if (!/^https?:\/\//i.test(url)) return null;
    try {
      const { buffer, contentType } = await this.download(url);
      if (!buffer.length) return null;
      let payload = buffer;
      let type = contentType;
      // 加密媒体（企微长连接）：先解密再落库，解不开就降级保留直链。
      if (el?.aesKey && decrypt) {
        const decrypted = decrypt(el, buffer);
        if (!decrypted || !decrypted.buffer.length) throw new Error('附件解密失败');
        payload = decrypted.buffer;
        type = decrypted.contentType || contentType;
      }
      // 加密响应常是 application/octet-stream，按字节头嗅探真实类型，
      // 否则浏览器不会把图片当图片渲染。
      if (kind === 'image') {
        const sniffed = sniffImageContentType(payload);
        if (sniffed) type = sniffed;
      }
      const ext = this.extensionOf(url, type, kind, name);
      return await this.minio.uploadBuffer(payload, MEDIA_PREFIX, { ext, contentType: type });
    } catch (e) {
      this.logger.warn(`附件落库失败（保留原直链）: ${(e as Error).message}`);
      return null;
    }
  }

  /** 下载远端附件，带字节上限。 */
  private async download(url: string): Promise<{ buffer: Buffer; contentType: string }> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > MAX_DOWNLOAD_BYTES) throw new Error('附件超过体积上限');
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error('附件超过体积上限');
      const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim();
      return { buffer: buf, contentType: contentType || 'application/octet-stream' };
    } finally {
      clearTimeout(timer);
    }
  }

  /** 从地址后缀 / Content-Type / 文件名推断扩展名。 */
  private extensionOf(
    url: string,
    contentType: string,
    kind: 'image' | 'voice' | 'file',
    name?: string,
  ): string {
    const fromName = name ? /\.([A-Za-z0-9]+)\s*$/.exec(name) : null;
    if (fromName) return fromName[1].toLowerCase();
    const clean = url.split('?')[0];
    const fromUrl = /\.([A-Za-z0-9]{1,8})$/.exec(clean);
    if (fromUrl) return fromUrl[1].toLowerCase();
    const byType: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/gif': 'gif',
      'image/webp': 'webp',
      'image/avif': 'avif',
      'image/bmp': 'bmp',
      'audio/mpeg': 'mp3',
      'audio/amr': 'amr',
      'audio/wav': 'wav',
      'audio/ogg': 'ogg',
      'application/pdf': 'pdf',
    };
    if (byType[contentType]) return byType[contentType];
    if (contentType.startsWith('image/')) return 'png';
    if (contentType.startsWith('audio/')) return 'mp3';
    return kind === 'file' ? 'bin' : 'dat';
  }

  /**
   * 把元素链压缩成可直接落日志的摘要（元素数量 + 类型），避免日志体膨胀。
   * 完整元素链随消息本体走，不重复写进每条日志。
   */
  static summarize(elements: MessageElement[] | undefined): Record<string, unknown> | null {
    if (!elements || !elements.length) return null;
    const types: Record<string, number> = {};
    for (const el of elements) types[el.type] = (types[el.type] || 0) + 1;
    return { count: elements.length, types };
  }
}
