import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';

/**
 * 企业微信 CLI 配置的唯一存储：由「系统设置 → 三方集成 → 企业微信」UI 维护，
 * 落盘 apps/api/runtime/wecom_cli_config.json（runtime 整体 gitignored）。
 *
 * CLI 自身的 bot 凭据由 wecom-cli 加密写入 <configDir>/credentials.enc（0600），
 * 本服务不接触明文凭证。configDir 默认指向 apps/api/wecom_cli（已 gitignore）：
 * 不能放在 runtime/ 下——CLI 自带路径沙箱 deny 清单会拒绝该目录的写操作，
 * 实测 auth init 写二维码会报 893006 PermissionError。
 */
export interface WecomCliCfg {
  /** 可执行文件绝对路径；留空则从 WECOM_CLI_BIN 或 PATH 查找 wecom-cli。 */
  binPath?: string;
  /** CLI 配置目录（等价 WECOM_CLI_CONFIG_DIR）；留空则使用 apps/api/wecom_cli。 */
  configDir?: string;
  /** 单次命令超时秒数，默认 60。 */
  timeoutSec?: number;
  /** npm 可执行文件绝对路径（用于版本检查/升级）；留空则取 WECOM_NPM_BIN 或 PATH 中的 npm。 */
  npmBin?: string;
  [key: string]: unknown;
}

export interface WecomConfigMasked {
  ok: boolean;
  configured: boolean;
  binPath: string;
  configDir: string;
  timeoutSec: number;
  /** 可执行文件是否已解析到位（绝对路径存在，或 PATH/WECOM_CLI_BIN 可找到）。 */
  binFound: boolean;
  npmBin: string;
  source: 'file' | 'none';
}

@Injectable()
export class WecomConfigService {
  private readonly logger = new Logger(WecomConfigService.name);
  private readonly file: string;
  readonly runtimeDir: string;
  readonly defaultConfigDir: string;

  constructor(private readonly config: ConfigService) {
    const root = path.resolve(
      this.config.get<string>('PROJECT_ROOT') || path.resolve(process.cwd(), '..'),
    );
    this.runtimeDir = path.join(root, 'apps', 'api', 'runtime');
    this.defaultConfigDir = path.join(root, 'apps', 'api', 'wecom_cli');
    this.file = path.join(this.runtimeDir, 'wecom_cli_config.json');
  }

  private readFile(): WecomCliCfg | null {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      return d && typeof d === 'object' ? (d as WecomCliCfg) : null;
    } catch {
      return null;
    }
  }

  private writeFile(cfg: WecomCliCfg): void {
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

  /** 每次调用都重新读文件，保存后立即热生效（无需重启后端）。 */
  read(): WecomCliCfg {
    return this.readFile() || {};
  }

  /** 实际生效的配置目录（配置留空时回退到 apps/api/wecom_cli）。 */
  resolvedConfigDir(cfg: WecomCliCfg = this.read()): string {
    return (typeof cfg.configDir === 'string' && cfg.configDir.trim()) || this.defaultConfigDir;
  }

  /** 可执行文件查找顺序：UI 配置绝对路径 → WECOM_CLI_BIN → PATH 中的 wecom-cli。 */
  resolveBin(cfg: WecomCliCfg = this.read()): string {
    const configured = typeof cfg.binPath === 'string' ? cfg.binPath.trim() : '';
    if (configured) return configured;
    const envBin = (process.env.WECOM_CLI_BIN || '').trim();
    if (envBin) return envBin;
    return 'wecom-cli';
  }

  /** npm 路径：UI 配置 → WECOM_NPM_BIN → PATH（Windows 用 npm.cmd）。 */
  resolveNpm(cfg: WecomCliCfg = this.read()): string {
    const v = typeof cfg.npmBin === 'string' ? cfg.npmBin.trim() : '';
    return v || process.env.WECOM_NPM_BIN || (process.platform === 'win32' ? 'npm.cmd' : 'npm');
  }

  /** PATH 查找（Linux 用 which / Windows 用 where），仅用于前端状态展示，不参与命令执行。 */
  private which(bin: string): boolean {
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const r = spawnSync(cmd, [bin], { encoding: 'utf-8', timeout: 3000 });
      return r.status === 0;
    } catch {
      return false;
    }
  }

  masked(): WecomConfigMasked {
    const cfg = this.readFile();
    const bin = this.resolveBin(cfg || {});
    const binFound = path.isAbsolute(bin) ? fs.existsSync(bin) : this.which(bin);
    return {
      ok: true,
      configured: !!cfg,
      binPath: bin,
      configDir: this.resolvedConfigDir(cfg || {}),
      timeoutSec: this.validTimeout(cfg?.timeoutSec),
      binFound,
      npmBin: this.resolveNpm(cfg || {}),
      source: cfg ? 'file' : 'none',
    };
  }

  private validTimeout(v: unknown): number {
    const n = Number(v);
    return Number.isFinite(n) && n >= 5 && n <= 900 ? Math.trunc(n) : 60;
  }

  /**
   * 部分更新：只处理显式传入的字段。未传的字段保持原值——
   * 前端把 configDir/timeoutSec 收进只读或高级区后，只提交 binPath/npmBin 时
   * 不能把用户此前设置的其他项清空。传空字符串表示恢复默认。
   */
  save(input: Record<string, unknown>): { ok: boolean; error?: string } & WecomConfigMasked {
    const body = input || {};
    const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);
    const str = (k: string) => (typeof body[k] === 'string' ? (body[k] as string).trim() : '');
    const next: WecomCliCfg = { ...(this.readFile() || {}) };

    if (has('binPath')) {
      const v = str('binPath');
      if (v && !path.isAbsolute(v)) {
        return { ...this.masked(), ok: false, error: 'CLI 路径须为绝对路径（留空则自动从 PATH 查找 wecom-cli）' };
      }
      if (v && !fs.existsSync(v)) {
        return { ...this.masked(), ok: false, error: `CLI 文件不存在：${v}` };
      }
      if (v) next.binPath = v; else delete next.binPath;
    }
    if (has('configDir')) {
      const v = str('configDir');
      if (v && !path.isAbsolute(v)) {
        return { ...this.masked(), ok: false, error: 'CLI 配置目录须为绝对路径（留空使用 apps/api/wecom_cli）' };
      }
      if (v) next.configDir = v; else delete next.configDir;
    }
    if (has('timeoutSec')) {
      const raw = body.timeoutSec;
      if (raw !== '' && raw !== undefined && raw !== null) {
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 5 || n > 900) {
          return { ...this.masked(), ok: false, error: '超时须为 5~900 秒之间的数字' };
        }
        next.timeoutSec = this.validTimeout(raw);
      } else delete next.timeoutSec;
    }
    if (has('npmBin')) {
      const v = str('npmBin');
      if (v && !path.isAbsolute(v)) {
        return { ...this.masked(), ok: false, error: 'npm 路径须为绝对路径（留空则自动从 PATH 查找 npm）' };
      }
      if (v && !fs.existsSync(v)) {
        return { ...this.masked(), ok: false, error: `npm 文件不存在：${v}` };
      }
      if (v) next.npmBin = v; else delete next.npmBin;
    }

    this.writeFile(next);
    this.logger.log(`企微 CLI 配置已通过 UI 保存（bin=${next.binPath || 'PATH'}, configDir=${this.resolvedConfigDir(next)}）`);
    return this.masked();
  }
}
