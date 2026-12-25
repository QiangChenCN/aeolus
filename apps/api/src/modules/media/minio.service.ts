import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { Client as MinioClient } from 'minio';
import { MinioConfigService, MinioCfg } from './minio-config.service.js';

/**
 * MinIO 图床（移植自 common/minio_common.py）。
 *
 * 对象名统一为「业务前缀 + 图片内容 SHA256 前 16 位」，天然幂等：
 * 同一张图永远同一对象名（重复上传只覆盖、不堆积），不同内容必得不同名（不会串图）。
 *
 * 配置来源：「系统设置 → MinIO 设置」UI 维护的 apps/api/runtime/minio_config.json
 * （见 MinioConfigService）。每次取配置都重新读文件并按指纹重建客户端，
 * 故 UI 保存后立即热生效，无需重启。
 */
@Injectable()
export class MinioService {
  private readonly logger = new Logger(MinioService.name);
  private client: MinioClient | null = null;
  private clientKey = '';
  private bucketEnsured = false;

  constructor(private readonly cfgSvc: MinioConfigService) {}

  private getClient(): { client: MinioClient; cfg: MinioCfg } {
    const cfg = this.cfgSvc.read();
    if (!cfg) {
      throw new Error(
        'MinIO 尚未配置：请到「系统设置 → MinIO 设置」填写并保存（apps/api/runtime/minio_config.json）',
      );
    }
    const key = JSON.stringify(cfg);
    if (!this.client || key !== this.clientKey) {
      this.client = new MinioClient({
        endPoint: cfg.endpoint,
        port: cfg.port ?? 9000,
        accessKey: cfg.access_key,
        secretKey: cfg.secret_key,
        useSSL: cfg.secure !== false,
      });
      this.clientKey = key;
      // 配置变了，bucket 状态需重新确认
      this.bucketEnsured = false;
    }
    return { client: this.client, cfg };
  }

  /**
   * 确保 bucket 存在且为 public-read（内联图须匿名 GET，否则群内图裂 403/AccessDenied）。
   *
   * 注意：bucket 即便已存在也必须应用 public-read 策略——很多部署使用「预建 bucket」，
   * 若只在 makeBucket 时设策略，预建 bucket 会一直保持非公开，导致匿名浏览器/群内图片
   * 全部 AccessDenied（MinIO 登录态能看到图，是因为带了凭证）。故统一在末尾 setBucketPolicy，
   * 与 bucket 是否新建无关。
   */
  private async ensureBucketPublic(client: MinioClient, bucket: string): Promise<void> {
    if (this.bucketEnsured) return;
    const exists = await client.bucketExists(bucket);
    if (!exists) {
      await client.makeBucket(bucket);
      this.logger.log(`已创建 bucket: ${bucket}`);
    }
    const policy = {
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Principal: { AWS: ['*'] },
          Action: ['s3:GetObject'],
          Resource: [`arn:aws:s3:::${bucket}/*`],
        },
      ],
    };
    await client.setBucketPolicy(bucket, JSON.stringify(policy));
    this.logger.log(`已确保 bucket public-read: ${bucket}`);
    this.bucketEnsured = true;
  }

  /** 图片文件内容 SHA256（分块读取，支持大文件）。 */
  private contentSha256(imgPath: string): string {
    const h = crypto.createHash('sha256');
    const fd = fs.openSync(imgPath, 'r');
    try {
      const buf = Buffer.alloc(65536);
      let n: number;
      while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
        h.update(buf.subarray(0, n));
      }
    } finally {
      fs.closeSync(fd);
    }
    return h.digest('hex');
  }

  /**
   * 上传本地图片到 MinIO 公开桶，返回公网直链。
   * prefix: 业务前缀（attendance / vp / taskboard / equip）。
   * 重试策略与 Python `with_retry(times=3, delay=4, backoff=2)` 一致。
   */
  async upload(imgPath: string, prefix: string): Promise<string> {
    const times = 3;
    let delay = 4;
    let last: unknown;
    for (let i = 1; i <= times; i++) {
      try {
        return await this.doUpload(imgPath, prefix);
      } catch (e) {
        last = e;
        this.logger.warn(`MinIO上传图片 第 ${i}/${times} 次失败: ${(e as Error).message}`);
        if (i < times) {
          await new Promise((r) => setTimeout(r, delay * 1000));
          delay *= 2;
        }
      }
    }
    this.logger.error(`MinIO上传图片 重试 ${times} 次后仍失败: ${(last as Error)?.message}`);
    throw last;
  }

  private async doUpload(imgPath: string, prefix: string): Promise<string> {
    const { client, cfg } = this.getClient();
    await this.ensureBucketPublic(client, cfg.bucket);
    if (!fs.existsSync(imgPath)) throw new Error(`图片不存在：${imgPath}`);
    const token = this.contentSha256(imgPath).slice(0, 16);
    const obj = `${prefix}/${token}.png`;
    await client.fPutObject(cfg.bucket, obj, imgPath, { 'Content-Type': 'image/png' });
    const url = `${cfg.public_base.replace(/\/+$/, '')}/${obj}`;
    this.logger.log(`图片已上传 MinIO: ${url}`);
    return url;
  }

  /**
   * 上传内存字节流（平台入站图片/文件），返回对象键（不是直链）。
   *
   * 键名规则与 upload() 一致：业务前缀 + 内容 SHA256 前 16 位，天然幂等——
   * 同一张图永远同一对象名，不同内容必得不同名。
   *
   * 返回键而不是直链，是因为入站图片要经本项目的媒体读取路由对外提供
   * （对齐 LangBot 的 /api/v1/files/image/<key>），直链会绕过该路由。
   */
  async uploadBuffer(
    buf: Buffer,
    prefix: string,
    opts: { ext?: string; contentType?: string } = {},
  ): Promise<string> {
    const { client, cfg } = this.getClient();
    await this.ensureBucketPublic(client, cfg.bucket);
    const token = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
    const ext = (opts.ext || 'bin').replace(/^\./, '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'bin';
    const obj = `${prefix}/${token}.${ext}`;
    await client.putObject(cfg.bucket, obj, buf, buf.length, {
      'Content-Type': opts.contentType || 'application/octet-stream',
    });
    this.logger.log(`对象已上传 MinIO: ${obj}`);
    return obj;
  }

  /**
   * 读取对象字节流。
   *
   * 键必须先过 normalizeObjectKey：拒绝绝对路径与 `..` 穿越，
   * 否则读取接口会被构造成任意对象读取。
   */
  async getObject(key: string): Promise<{ buffer: Buffer; contentType: string } | null> {
    const safe = normalizeObjectKey(key);
    if (!safe) return null;
    const { client, cfg } = this.getClient();
    const stream = await client.getObject(cfg.bucket, safe);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return { buffer: Buffer.concat(chunks), contentType: guessContentType(safe) };
  }
}

/** 对象键白名单：只允许 `前缀/名字.扩展` 形态，拒绝 `..`、绝对路径与空段。 */
export function normalizeObjectKey(key: string): string | null {
  const raw = String(key || '').trim();
  if (!raw || raw.length > 512) return null;
  if (raw.includes('..') || raw.startsWith('/') || raw.includes('\\')) return null;
  if (!/^[A-Za-z0-9_\-/]+\.[A-Za-z0-9]+$/.test(raw)) return null;
  const segs = raw.split('/');
  if (segs.some((s) => !s || s === '.' || s === '..')) return null;
  return raw;
}

/** 按扩展名推断 Content-Type（对齐 LangBot files.py 的 mime 猜测）。 */
export function guessContentType(key: string): string {
  const ext = key.slice(key.lastIndexOf('.') + 1).toLowerCase();
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'svg':
      return 'image/svg+xml';
    case 'bmp':
      return 'image/bmp';
    case 'pdf':
      return 'application/pdf';
    case 'txt':
      return 'text/plain; charset=utf-8';
    case 'json':
      return 'application/json';
    case 'mp3':
      return 'audio/mpeg';
    case 'amr':
      return 'audio/amr';
    case 'wav':
      return 'audio/wav';
    default:
      return 'application/octet-stream';
  }
}
