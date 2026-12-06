import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { ROOT } from '../../config/paths';

const execFileAsync = promisify(execFile);

/** AI 助手编排：状态本地探测，执行转发 Python DSH SDK（只做编排，不做计算）。 */
@Injectable()
export class AiService {
  constructor(private readonly config: ConfigService) {}

  /**
   * 本地探测 DSH 运行时，不再回打 Python 8900：
   * 1) dsh 可执行文件（与 AiWebProxyService 同一路径约定）；
   * 2) 同 venv 的 Python 能否 import deepseek_harness（与旧 Python /api/ai/status 同口径）。
   */
  async status(): Promise<Record<string, unknown>> {
    const bin = this.dshBin();
    if (!fs.existsSync(bin)) {
      return {
        ok: false,
        available: false,
        source: 'nest-local',
        error: `DSH 可执行文件不存在：${bin}（请先 uv sync）`,
      };
    }
    const python = this.dshPython(bin);
    if (!python) {
      return {
        ok: false,
        available: false,
        source: 'nest-local',
        error: `未找到 DSH Python 解释器：${path.dirname(bin)}`,
      };
    }
    try {
      await execFileAsync(python, ['-c', 'from deepseek_harness import DeepSeekHarness'], {
        timeout: 3000,
        windowsHide: true,
      });
      return { ok: true, available: true, source: 'nest-local' };
    } catch (e) {
      const err = e as Error & { stderr?: string | Buffer };
      const stderr = String(err.stderr ?? '').trim();
      const detail = (stderr.split('\n').pop() || err.message || '未知错误').slice(0, 300);
      return {
        ok: false,
        available: false,
        source: 'nest-local',
        error: `deepseek-harness-sdk 不可用：${detail}`,
      };
    }
  }

  async run(url: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    // 绝不把密钥写进日志 / 错误体；只透传给环回计算服务。
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (typeof payload.apiKey === 'string' && payload.apiKey) {
      headers['x-dsh-api-key'] = payload.apiKey;
      delete payload.apiKey;
    }
    if (typeof payload.baseUrl === 'string' && payload.baseUrl) {
      headers['x-dsh-base-url'] = payload.baseUrl;
      delete payload.baseUrl;
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout((Number(payload.timeoutSeconds) || 300) * 1000 + 30000),
      });
      const text = await res.text();
      const data = text ? JSON.parse(text) : {};
      if (!res.ok || data.ok === false) {
        return { ok: false, error: data.error || `upstream responded ${res.status}` };
      }
      return { ok: true, ...data };
    } catch (e) {
      return { ok: false, error: `AI 执行失败：${(e as Error).message}` };
    }
  }

  private dshBin(): string {
    const override = this.config.get<string>('DSH_WEB_BIN')?.trim();
    return override || path.join(ROOT, 'services', 'compute', '.venv', 'bin', 'dsh');
  }

  private dshPython(bin: string): string | null {
    const override = this.config.get<string>('DSH_PYTHON_BIN')?.trim();
    if (override) return override;
    const dir = path.dirname(bin);
    const names = process.platform === 'win32' ? ['python.exe', 'python'] : ['python', 'python3'];
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }
}
