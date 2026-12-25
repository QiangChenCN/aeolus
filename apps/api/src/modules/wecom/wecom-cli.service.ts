import { Injectable, Logger } from '@nestjs/common';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WecomConfigService } from './wecom-config.service.js';

const execFileAsync = promisify(execFile);

/**
 * 企业微信官方 CLI（@wecom/cli，可执行文件 wecom-cli）的进程封装。
 *
 * 设计要点：
 *  · CLI 的服务目录/工具 schema 在线下发，因此不硬编码任何业务方法名，统一做
 *    `wecom-cli <service> <method...> --json ...` 通用代理，CLI 升级后仍然可用；
 *  · 所有命令用 execFile 参数数组（不经 shell），service/method 做严格字符校验；
 *  · 进程级 timeout 主动 kill，stash stdout/stderr/exitCode 原文一并回传——
 *    任何失败都带完整上下文，绝不吞掉错误只回一句「调用失败」；
 *  · 机器人凭证由 CLI 自己加密存 credentials.enc，本服务不接触明文。
 */
export interface WecomRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  command?: string;
  data?: unknown;
  error?: string;
}

const NAME_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;

export interface WecomUpgradeProgress {
  /** install=首次安装，upgrade=版本更新；共用同一任务槽位，避免并发执行两个 npm install。 */
  kind: 'install' | 'upgrade';
  running: boolean;
  phase: 'idle' | 'checking' | 'install' | 'done' | 'error';
  detail: string;
  percent: number;
  current: string | null;
  latest: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
}

/** 从 `wecom-cli 1.3.4 (linux amd64 ...)` / npm 输出中提取版本号。 */
function extractVersion(s: string): string {
  const m = String(s || '').match(/\d+\.\d+\.\d+(?:[-.][0-9A-Za-z.]+)?/);
  return m ? m[0] : '';
}

/** 语义版本简单比较：返回 1(a>b) / 0(相等) / -1(a<b)，预发布按数字段处理。 */
function compareVersions(a: string, b: string): number {
  const pa = String(a || '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? parseInt(x, 10) : 0));
  const pb = String(b || '').split(/[.-]/).map((x) => (/^\d+$/.test(x) ? parseInt(x, 10) : 0));
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

@Injectable()
export class WecomCliService {
  private readonly logger = new Logger(WecomCliService.name);
  private upgradeProgress: WecomUpgradeProgress = {
    kind: 'upgrade', running: false, phase: 'idle', detail: '', percent: 0,
    current: null, latest: null, startedAt: null, finishedAt: null, error: null,
  };
  private upgradeTimer: NodeJS.Timeout | null = null;

  constructor(private readonly cfg: WecomConfigService) {}

  private parseJson(s: string): unknown | undefined {
    const t = (s || '').trim();
    if (!t) return undefined;
    try {
      return JSON.parse(t);
    } catch {
      return undefined; // 输出非 JSON 时原样保留在 stdout，调用方仍可排查
    }
  }

  private errorText(e: unknown, stdout: string, stderr: string, timeoutSec: number, bin: string): string {
    const err = e as { code?: number | string; killed?: boolean; signal?: string; message?: string };
    if (err?.code === 'ENOENT') {
      return `找不到可执行文件「${bin}」。请执行 npm install -g @wecom/cli，或在设置页填写 CLI 绝对路径。`;
    }
    if (err?.killed || err?.signal === 'SIGTERM') {
      return `命令超时（${timeoutSec}s），进程已被终止。可在设置页调大超时后重试。`;
    }
    const data = this.parseJson(stdout) as { error?: { message?: string; code?: number } } | undefined;
    if (data?.error?.message) {
      const code = data.error.code == null ? '' : `（code ${data.error.code}）`;
      return `${data.error.message}${code}`;
    }
    return stderr.trim() || stdout.trim() || err?.message || `CLI 异常退出（code ${String(err?.code)}）`;
  }

  /** 统一命令执行：所有失败都带 stdout/stderr/exitCode/command，便于彻底定位。 */
  private async run(args: string[], timeoutOverride?: number): Promise<WecomRunResult> {
    const cfg = this.cfg.read();
    const bin = this.cfg.resolveBin(cfg);
    const configDir = this.cfg.resolvedConfigDir(cfg);
    const timeoutSec = timeoutOverride ?? (typeof cfg.timeoutSec === 'number' ? cfg.timeoutSec : 60);
    const command = [bin, ...args].join(' ');
    try {
      fs.mkdirSync(configDir, { recursive: true, mode: 0o700 });
    } catch (e) {
      return {
        ok: false, stdout: '', stderr: '', exitCode: null, command,
        error: `无法创建 CLI 配置目录 ${configDir}：${(e as Error).message}`,
      };
    }
    const env = { ...process.env, WECOM_CLI_CONFIG_DIR: configDir } as NodeJS.ProcessEnv;
    try {
      const r = await execFileAsync(bin, args, {
        cwd: this.cfg.runtimeDir,
        env,
        encoding: 'utf8',
        timeout: timeoutSec * 1000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
      const stdout = String(r.stdout || '');
      const stderr = String(r.stderr || '');
      return { ok: true, stdout, stderr, exitCode: 0, command, data: this.parseJson(stdout) };
    } catch (e) {
      const x = e as { stdout?: string | Buffer; stderr?: string | Buffer; code?: number | string };
      const stdout = x.stdout ? String(x.stdout) : '';
      const stderr = x.stderr ? String(x.stderr) : '';
      const exitCode = typeof x.code === 'number' ? x.code : null;
      const error = this.errorText(e, stdout, stderr, timeoutSec, bin);
      this.logger.warn(`wecom-cli 调用失败：${command} → ${error}`);
      return { ok: false, stdout, stderr, exitCode, command, error, data: this.parseJson(stdout) };
    }
  }

  /** 授权状态：CLI 输出 authorized / unauthorized 单行。未授权不是调用错误，是业务状态。 */
  async status(): Promise<{
    ok: boolean; authorized: boolean; raw: string; error?: string; detail?: WecomRunResult;
  }> {
    const r = await this.run(['auth', 'show', '--status']);
    const raw = (r.stdout || '').trim().split(/\r?\n/).pop()?.trim() || '';
    if (raw === 'authorized' || raw === 'unauthorized') {
      return { ok: true, authorized: raw === 'authorized', raw };
    }
    return {
      ok: false, authorized: false, raw,
      error: r.error || '无法解析 wecom-cli 授权状态',
      detail: r,
    };
  }

  async version(): Promise<{ ok: boolean; version?: string; error?: string; detail?: WecomRunResult }> {
    const r = await this.run(['--version'], 20);
    if (!r.ok) return { ok: false, error: r.error, detail: r };
    return { ok: true, version: r.stdout.trim() || r.stderr.trim() };
  }

  /** 检查更新：当前版本来自 CLI --version，最新版本来自 npm view（只读查询，不改环境）。 */
  async checkUpdate(): Promise<{
    ok: boolean; current: string; latest: string | null; needsUpdate: boolean;
    error?: string; detail?: WecomRunResult;
  }> {
    const cur = await this.version();
    if (!cur.ok) {
      return { ok: false, current: '', latest: null, needsUpdate: false, error: cur.error };
    }
    const current = extractVersion(cur.version || '');
    if (!current) {
      return { ok: false, current: '', latest: null, needsUpdate: false, error: `无法解析当前版本号：${cur.version || '（空）'}` };
    }
    const npm = await this.npmRun(['view', '@wecom/cli', 'version'], 30);
    if (!npm.ok) {
      return { ok: false, current, latest: null, needsUpdate: false, error: npm.error, detail: npm };
    }
    const latest = extractVersion(npm.stdout);
    if (!latest) {
      return { ok: false, current, latest: null, needsUpdate: false, error: `无法解析 npm 返回的版本：${npm.stdout.slice(0, 200)}`, detail: npm };
    }
    return { ok: true, current, latest, needsUpdate: compareVersions(latest, current) > 0 };
  }

  private async npmRun(args: string[], timeoutSec = 60): Promise<WecomRunResult> {
    const npm = this.cfg.resolveNpm();
    const command = [npm, ...args].join(' ');
    try {
      const r = await execFileAsync(npm, args, {
        cwd: this.cfg.runtimeDir,
        encoding: 'utf8',
        timeout: timeoutSec * 1000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      });
      const stdout = String(r.stdout || '');
      const stderr = String(r.stderr || '');
      return { ok: true, stdout, stderr, exitCode: 0, command, data: this.parseJson(stdout) };
    } catch (e) {
      const x = e as { stdout?: string | Buffer; stderr?: string | Buffer; code?: number | string; killed?: boolean; message?: string };
      const stdout = x.stdout ? String(x.stdout) : '';
      const stderr = x.stderr ? String(x.stderr) : '';
      const error = x.code === 'ENOENT'
        ? `找不到 npm「${npm}」。请在设置页填写 npm 绝对路径，或设置 WECOM_NPM_BIN。`
        : x.killed ? `npm 命令超时（${timeoutSec}s）`
          : stderr.trim() || stdout.trim() || x.message || `npm 异常退出（code ${String(x.code)}）`;
      return {
        ok: false, stdout, stderr,
        exitCode: typeof x.code === 'number' ? x.code : null,
        command, error,
      };
    }
  }

  /** 当前升级任务进度快照。 */
  getUpgradeProgress(): WecomUpgradeProgress {
    return { ...this.upgradeProgress };
  }

  /** 启动异步升级，立即返回进度；重复调用不会并发启动第二个任务。 */
  startUpgrade(): WecomUpgradeProgress {
    if (this.upgradeProgress.running) return this.getUpgradeProgress();
    this.upgradeProgress = {
      kind: 'upgrade', running: true, phase: 'checking', detail: '检查版本', percent: 1,
      current: null, latest: null, startedAt: new Date().toISOString(), finishedAt: null, error: null,
    };
    void this.runNpmJob();
    return this.getUpgradeProgress();
  }

  /** 启动异步安装：npm install -g @wecom/cli。已安装则直接返回完成态。 */
  startInstall(): WecomUpgradeProgress {
    if (this.upgradeProgress.running) return this.getUpgradeProgress();
    if (this.cfg.masked().binFound) {
      return {
        kind: 'install', running: false, phase: 'done', detail: '已安装 wecom-cli', percent: 100,
        current: null, latest: null, startedAt: null, finishedAt: new Date().toISOString(), error: null,
      };
    }
    this.upgradeProgress = {
      kind: 'install', running: true, phase: 'install', detail: '安装中', percent: 1,
      current: null, latest: null, startedAt: new Date().toISOString(), finishedAt: null, error: null,
    };
    void this.runNpmJob();
    return this.getUpgradeProgress();
  }

  /** 后台执行 npm 任务：upgrade 先只读检查版本，install 直接安装；全过程更新阶段与原文输出。 */
  private async runNpmJob(): Promise<void> {
    const p = this.upgradeProgress;
    const isInstall = p.kind === 'install';
    const verb = isInstall ? '安装' : '更新';
    let out = '';
    let err = '';
    let code = -1;
    try {
      if (!isInstall) {
        const info = await this.checkUpdate();
        p.current = info.current;
        p.latest = info.latest;
        if (!info.ok) {
          p.phase = 'error'; p.detail = '检查更新失败';
          p.error = info.error || '检查更新失败';
          return;
        }
        if (!info.needsUpdate) {
          p.phase = 'done'; p.detail = '已是最新版本'; p.percent = 100;
          return;
        }
      }

      p.phase = 'install'; p.detail = `${verb}中`; p.percent = 50;
      const npm = this.cfg.resolveNpm();
      const pkg = isInstall ? '@wecom/cli' : '@wecom/cli@latest';
      const child = spawn(npm, ['install', '-g', pkg], {
        cwd: this.cfg.runtimeDir, windowsHide: true,
      });
      const onData = (d: Buffer | string) => {
        const s = String(d);
        out += s;
        p.detail = `${verb}中：${(s.trim() || out.trim()).slice(-180)}`;
      };
      child.stdout?.on('data', onData);
      child.stderr?.on('data', (d) => { err += String(d); onData(d); });
      this.upgradeTimer = setTimeout(() => {
        child.kill('SIGTERM');
        err += `\n${verb}超时（300s）`;
      }, 300000);
      code = await new Promise<number>((resolve) => {
        child.on('error', (e) => { err += e.message; resolve(-1); });
        child.on('close', (c) => resolve(c ?? -1));
      });

      if (code === 0) {
        p.phase = 'done'; p.percent = 100;
        p.detail = isInstall
          ? '安装完成（若仍提示找不到，请重启后端或填写 CLI 绝对路径）'
          : '更新完成';
      } else {
        p.phase = 'error'; p.detail = `${verb}失败`;
        p.error = err.trim() || out.trim().slice(-2000) || `npm 退出码 ${code}`;
      }
    } catch (e) {
      p.phase = 'error'; p.detail = `${verb}失败`; p.error = (e as Error).message;
    } finally {
      if (this.upgradeTimer) { clearTimeout(this.upgradeTimer); this.upgradeTimer = null; }
      p.running = false;
      p.finishedAt = new Date().toISOString();
    }
  }

  /** schema list / schema get <service.resource.method>：命令定义在线，原样透传。 */
  async schema(name?: string): Promise<WecomRunResult> {
    if (!name) return this.run(['schema', 'list']);
    const key = String(name).trim();
    if (!/^[A-Za-z0-9_.-]+$/.test(key) || key.includes('..')) {
      return { ok: false, stdout: '', stderr: '', exitCode: null, error: 'schema 名称只能包含字母、数字、下划线、连字符和点' };
    }
    return this.run(['schema', 'get', key]);
  }

  /** 通用业务调用：method 支持点号或空格分隔的嵌套资源路径，如 aibot.sessions.list。 */
  async invoke(input: Record<string, unknown>): Promise<WecomRunResult> {
    const service = String(input?.service || '').trim();
    const method = String(input?.method || '').trim();
    if (!NAME_RE.test(service)) {
      return { ok: false, stdout: '', stderr: '', exitCode: null, error: 'service 不合法（字母开头，仅允许字母/数字/下划线/连字符）' };
    }
    const parts = method.split(/[.\s]+/).filter(Boolean);
    if (!parts.length || parts.some((p) => !NAME_RE.test(p))) {
      return { ok: false, stdout: '', stderr: '', exitCode: null, error: 'method 不合法（如 sessions.list 或 "sessions list"）' };
    }
    const args = [service, ...parts];
    const json = input?.json;
    if (json !== undefined && json !== null && json !== '') {
      args.push('--json', typeof json === 'string' ? json : JSON.stringify(json));
    }
    return this.run(args);
  }

  // ── 扫码授权（后台进程 + 二维码文件 + 日志） ──

  private paths(): { configDir: string; qr: string; pid: string; log: string } {
    const configDir = this.cfg.resolvedConfigDir();
    return {
      configDir,
      // CLI 沙箱把整个 configDir 列为保护路径，--output-qrcode 不能写进去
      // （实测 893006 PermissionError），故二维码落系统临时目录，由本服务读取后转 data URL。
      qr: path.join(os.tmpdir(), 'wecom-cli-qrcode.png'),
      pid: path.join(configDir, 'auth-init.pid'),
      log: path.join(configDir, 'auth-init.log'),
    };
  }

  private readPid(file: string): number | null {
    try {
      const n = Number(fs.readFileSync(file, 'utf-8').trim());
      return Number.isFinite(n) && n > 0 ? n : null;
    } catch {
      return null;
    }
  }

  private pidAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  /** 启动扫码授权：后台 spawn（等待扫码最长 5 分钟），二维码落盘供前端轮询展示。 */
  async authInit(): Promise<{ ok: boolean; error?: string; qrcode?: string }> {
    // 同步预检：spawn 的 ENOENT 是异步 error 事件，若不先查会先回 ok 再失败，误导前端。
    const available = this.cfg.masked();
    if (!available.binFound) {
      return {
        ok: false,
        error: `找不到可执行文件「${available.binPath}」。请先执行 npm install -g @wecom/cli，或在设置页填写 CLI 绝对路径。`,
      };
    }
    // 已授权时拒绝重复扫码：CLI 未提供 logout，重复 init 会覆盖现有凭证且无必要。
    const current = await this.status();
    if (current.ok && current.authorized) {
      return { ok: false, error: '当前已是授权状态，无需扫码授权' };
    }
    const p = this.paths();
    const old = this.readPid(p.pid);
    if (old && this.pidAlive(old)) {
      return { ok: false, error: `已有扫码授权进行中（PID ${old}），请先取消或等待完成` };
    }
    const cfg = this.cfg.read();
    const bin = this.cfg.resolveBin(cfg);
    try {
      fs.mkdirSync(p.configDir, { recursive: true, mode: 0o700 });
      try { fs.unlinkSync(p.qr); } catch { /* 无旧二维码 */ }
      const fd = fs.openSync(p.log, 'a', 0o600);
      const env = { ...process.env, WECOM_CLI_CONFIG_DIR: p.configDir } as NodeJS.ProcessEnv;
      const child = spawn(
        bin,
        ['auth', 'init', '--noninteractive', '--no-browser', '--output-qrcode', p.qr],
        { cwd: this.cfg.runtimeDir, env, detached: true, stdio: ['ignore', fd, fd], windowsHide: true },
      );
      fs.closeSync(fd);
      child.on('error', (e) => {
        try { fs.appendFileSync(p.log, `\n[spawn error] ${e.message}\n`); } catch { /* 日志失败不影响主流程 */ }
      });
      fs.writeFileSync(p.pid, String(child.pid || ''), { mode: 0o600 });
      child.unref();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `启动扫码授权失败：${(e as Error).message}` };
    }
  }

  /** 二维码 PNG → data URL；未生成时 ready=false，前端继续轮询。 */
  qrcode(): { ok: boolean; ready: boolean; dataUrl?: string; error?: string } {
    const p = this.paths();
    try {
      const buf = fs.readFileSync(p.qr);
      return { ok: true, ready: true, dataUrl: `data:image/png;base64,${buf.toString('base64')}` };
    } catch {
      return { ok: true, ready: false };
    }
  }

  /** 授权日志尾部：扫码失败时把 CLI 原始 stderr 透出，便于彻底定位。 */
  authLog(): { ok: boolean; log: string } {
    const p = this.paths();
    try {
      const s = fs.readFileSync(p.log, 'utf-8');
      return { ok: true, log: s.length > 6000 ? s.slice(-6000) : s };
    } catch {
      return { ok: true, log: '' };
    }
  }

  /** 取消扫码：终止后台进程并清理二维码/PID，不留半截授权态。 */
  authCancel(): { ok: boolean; error?: string } {
    const p = this.paths();
    const pid = this.readPid(p.pid);
    const errors: string[] = [];
    if (pid && this.pidAlive(pid)) {
      try {
        process.kill(process.platform === 'win32' ? pid : -pid, 'SIGTERM');
      } catch (e) {
        try { process.kill(pid, 'SIGTERM'); } catch (e2) { errors.push((e2 as Error).message); }
      }
    }
    for (const f of [p.qr, p.pid]) {
      try { fs.unlinkSync(f); } catch { /* 已不存在 */ }
    }
    return errors.length ? { ok: false, error: errors.join('；') } : { ok: true };
  }
}
