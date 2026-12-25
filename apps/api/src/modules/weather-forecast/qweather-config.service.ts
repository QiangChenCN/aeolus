import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { dirs } from '../../config/paths.js';
import { lookupLocation } from './geocode.js';

export interface QweatherCfg {
  key?: string;
  /** 城市搜索服务的独立 Key（高德/百度等与和风不同），留空则复用天气 Key。 */
  geo_key?: string;
  api_base?: string;
  geo_base?: string;
  updated_at?: string;
  updated_by?: string;
  [key: string]: unknown;
}

export interface QweatherMasked {
  ok: boolean;
  configured: boolean;
  key_hint?: string;
  geo_key_hint?: string;
  api_base: string;
  geo_base: string;
  source: 'file' | 'env' | 'none';
  updated_at?: string;
  updated_by?: string;
}

export interface QweatherEffective {
  key: string;
  geoKey: string;
  apiBase: string;
  geoBase: string;
}

export interface QweatherVerifyResult {
  ok: boolean;
  key_hint?: string;
  geo_key_hint?: string;
  api_base: string;
  geo_base: string;
  elapsed_ms: number;
  city?: string;
  code?: string;
  error?: string;
}

const DEFAULT_API_BASE = 'https://devapi.qweather.com';
const DEFAULT_GEO_BASE = 'https://geoapi.qweather.com';

/** 和风天气凭证：UI 保存到 runtime/qweather_config.json（0600），env 仅作兜底。 */
@Injectable()
export class QweatherConfigService {
  private readonly logger = new Logger(QweatherConfigService.name);
  private readonly file = dirs.runtime('qweather_config.json');

  constructor(private readonly config: ConfigService) {}

  private readFile(): QweatherCfg | null {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      return d && typeof d === 'object' ? (d as QweatherCfg) : null;
    } catch {
      return null;
    }
  }

  private writeFile(cfg: QweatherCfg): void {
    const tmp = `${this.file}.tmp`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { encoding: 'utf-8', mode: 0o600 });
    fs.renameSync(tmp, this.file);
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      /* 权限微调失败不影响写入 */
    }
  }

  private envKey(): string {
    return (this.config.get<string>('QWEATHER_KEY') || '').trim();
  }

  private envGeoKey(): string {
    return (this.config.get<string>('QWEATHER_GEO_KEY') || '').trim();
  }

  private envApiBase(): string {
    return (this.config.get<string>('QWEATHER_API_BASE') || DEFAULT_API_BASE).trim();
  }

  private envGeoBase(): string {
    return (this.config.get<string>('QWEATHER_GEO_BASE') || DEFAULT_GEO_BASE).trim();
  }

  private hint(key: string): string | undefined {
    if (!key) return undefined;
    if (key.length <= 5) return key[0] + '****';
    return key.slice(0, 3) + '****' + key.slice(-2);
  }

  /** 取数侧实际使用的配置：文件优先，env 兜底。 */
  effective(): QweatherEffective {
    const file = this.readFile();
    return {
      key: (file?.key || this.envKey()).trim(),
      geoKey: (file?.geo_key || this.envGeoKey()).trim(),
      apiBase: (file?.api_base || this.envApiBase()).replace(/\/+$/, ''),
      geoBase: (file?.geo_base || this.envGeoBase()).replace(/\/+$/, ''),
    };
  }

  /** 前端展示用脱敏快照：Key 明文永不外泄。 */
  masked(): QweatherMasked {
    const file = this.readFile();
    const envKey = this.envKey();
    const key = (file?.key || envKey).trim();
    const cfg = this.effective();
    return {
      ok: true,
      configured: !!key,
      key_hint: this.hint(key),
      geo_key_hint: this.hint(cfg.geoKey),
      api_base: cfg.apiBase,
      geo_base: cfg.geoBase,
      source: file?.key ? 'file' : envKey ? 'env' : 'none',
      updated_at: file?.updated_at,
      updated_by: file?.updated_by,
    };
  }

  /** UI 保存：Key 留空 = 沿用已保存值（或 env 兜底）；首次无 Key 必须填写。 */
  save(input: Record<string, unknown>, actor = ''): { ok: boolean; error?: string } & QweatherMasked {
    const key = typeof input?.key === 'string' ? input.key.trim() : '';
    const geoKey = typeof input?.geo_key === 'string' ? input.geo_key.trim() : '';
    const clearGeoKey = input?.clear_geo_key === true || input?.clear_geo_key === 'true';
    const apiBase = typeof input?.api_base === 'string' ? input.api_base.trim() : '';
    const geoBase = typeof input?.geo_base === 'string' ? input.geo_base.trim() : '';

    const existing = this.readFile() || {};
    const finalKey = key || (existing.key ? String(existing.key) : '');
    const finalGeoKey = clearGeoKey ? '' : (geoKey || (existing.geo_key ? String(existing.geo_key) : ''));
    if (!finalKey && !this.envKey()) {
      return { ...this.masked(), ok: false, error: '和风天气 Key 不能为空（首次配置须填写）' };
    }
    if (apiBase && !this.validUrl(apiBase)) {
      return { ...this.masked(), ok: false, error: '天气 API 基址必须是合法的 http(s) URL' };
    }
    if (geoBase && !this.validUrl(geoBase)) {
      return { ...this.masked(), ok: false, error: '城市搜索 API 基址必须是合法的 http(s) URL' };
    }

    const next: QweatherCfg = { ...existing };
    if (finalKey) next.key = finalKey;
    if (finalGeoKey) next.geo_key = finalGeoKey;
    else delete next.geo_key;
    if (apiBase) next.api_base = apiBase.replace(/\/+$/, '');
    else delete next.api_base;
    if (geoBase) next.geo_base = geoBase.replace(/\/+$/, '');
    else delete next.geo_base;
    next.updated_at = new Date().toISOString();
    next.updated_by = String(actor || '').slice(0, 64);

    this.writeFile(next);
    this.logger.log(`和风天气配置已通过 UI 保存（source=file, key=${this.hint(finalKey) || 'env'}）`);
    return this.masked();
  }

  private validUrl(v: string): boolean {
    try {
      const u = new URL(v);
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }

  /** 连通性验证：用当前生效配置真实调用一次城市搜索，不回传 Key。 */
  async verify(): Promise<QweatherVerifyResult> {
    const cfg = this.effective();
    const started = Date.now();
    const base = {
      api_base: cfg.apiBase,
      geo_base: cfg.geoBase,
      key_hint: this.hint(cfg.key),
      geo_key_hint: this.hint(cfg.geoKey),
    };
    if (!cfg.key) {
      return { ok: false, ...base, elapsed_ms: 0, error: '未配置和风天气 Key，请先在上方填写并保存' };
    }
    try {
      const geo = await lookupLocation(cfg.geoBase, cfg.geoKey || cfg.key, '北京');
      return {
        ok: true,
        ...base,
        elapsed_ms: Date.now() - started,
        city: geo.name || '北京',
      };
    } catch (e) {
      return {
        ok: false,
        ...base,
        elapsed_ms: Date.now() - started,
        error: e instanceof Error ? e.message : '验证失败',
      };
    }
  }
}
