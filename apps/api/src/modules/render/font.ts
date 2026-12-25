import { Logger } from '@nestjs/common';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import { GlobalFonts } from '@napi-rs/canvas';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * 中文渲染字体解析（移植自 common/ding_common.py 的 resolve_font_path）。
 *
 * 优先级：DING_FONT_PATH → 各平台常见 CJK 字体 → Linux `fc-match` 兜底。
 * 解析结果注册进 @napi-rs/canvas 的全局字体表，之后按 FONT_FAMILY 引用即可。
 */
const logger = new Logger('RenderFont');

/** 注册到 canvas 的字体族名（内部固定，外部无需关心）。 */
export const FONT_FAMILY = 'SimHei';

/**
 * SourceHanSans.ttc 的 face 顺序：0=JP / 1=KR / 2=SC / 3=TC / 4=HK。
 * @napi-rs/canvas 的 registerFromPath 只取 TTC 的 index 0（日文字形），
 * 会把「门/直/骨/者」等简中汉字渲成日文写法。故在注册前把 SC face 抽成
 * 独立 OTF（缓存到 runtime，不入库），保证用简体字形。
 */
const SC_FACE_INDEX = 2;

let registered: string | null = null;

/**
 * 从当前文件位置向上回溯，定位仓库内置的中文字体。
 *
 * 兼容两种运行布局：
 * - 开发（`nest start`）：__dirname = src/modules/render → 上溯到 apps/api/assets/…
 * - 生产（`node dist/src/main.js`）：__dirname = dist/src/modules/render → 上溯到 apps/api/assets/…
 * 这样不依赖 `nest build` 是否把 assets 拷进 dist，也不依赖系统装字体。
 */
export function findBundledFont(): string | null {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const cand = path.join(dir, 'assets', 'fonts', 'SourceHanSans.ttc');
    if (fs.existsSync(cand)) return cand;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

export function resolveFontPath(): string {
  const env = process.env.DING_FONT_PATH;
  if (env && fs.existsSync(env)) return env;

  // 项目内置字体：跟随仓库走，开发/生产都不依赖系统装字体。仅用 Source Han Sans 完整版
  // （Adobe 发行，= NotoSansCJK 合集，含 SC/TC/JP/KR，TTC index 0 即简体中文）。
  const bundled = findBundledFont();

  const candidates = [
    ...(bundled ? [bundled] : []),
    'C:/Windows/Fonts/simhei.ttf',
    'C:/Windows/Fonts/msyh.ttc',
    'C:/Windows/Fonts/msyh.ttf',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
    '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf',
    '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
    '/System/Library/Fonts/PingFang.ttc',
    '/System/Library/Fonts/STHeiti Light.ttc',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  try {
    const out = execFileSync('fc-match', ['-f', '%{file}', ':lang=zh'], {
      encoding: 'utf-8',
      timeout: 5000,
    }).trim();
    if (out && fs.existsSync(out)) return out;
  } catch {
    /* 无 fontconfig 环境：忽略 */
  }
  logger.warn(
    `未找到可用中文字体，回退默认路径（渲染中文将变方块，请安装 fonts-wqy-zenhei 或设 DING_FONT_PATH）: ${candidates[0]}`,
  );
  return candidates[0];
}

/** 从 TTC 抽取指定 face 为独立 OTF 字节（@napi-rs/canvas 不支持指定 TTC index）。 */
function extractTtcFace(buf: Buffer, faceIndex: number): Buffer | null {
  if (buf.toString('ascii', 0, 4) !== 'ttcf') return null;
  const numFonts = buf.readUInt32BE(8);
  if (faceIndex >= numFonts) return null;
  const faceOffset = buf.readUInt32BE(12 + faceIndex * 4);
  const numTables = buf.readUInt16BE(faceOffset + 4);
  const headerSize = 12 + numTables * 16;
  let dataOffset = headerSize;
  const infos: { rec: number; origOffset: number; length: number; newOffset: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const rec = faceOffset + 12 + i * 16;
    const origOffset = buf.readUInt32BE(rec + 8);
    const length = buf.readUInt32BE(rec + 12);
    infos.push({ rec, origOffset, length, newOffset: dataOffset });
    dataOffset += Math.ceil(length / 4) * 4;
  }
  const out = Buffer.alloc(dataOffset);
  buf.copy(out, 0, faceOffset, faceOffset + headerSize);
  for (const info of infos) {
    buf.copy(out, info.rec - faceOffset, info.rec, info.rec + 8);
    out.writeUInt32BE(info.newOffset, info.rec - faceOffset + 8);
    out.writeUInt32BE(info.length, info.rec - faceOffset + 12);
    buf.copy(out, info.newOffset, info.origOffset, info.origOffset + info.length);
  }
  return out;
}

/** 从当前文件向上找含 assets/fonts 的目录，即 apps/api 根（兼容 src 与 dist 布局）。 */
function findApiRoot(): string | null {
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, 'assets', 'fonts'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** SC 独立字体缓存路径（runtime 已 gitignore）；仅当源是 TTC 时才需要。 */
function scFontCachePath(): string | null {
  const src = resolveFontPath();
  if (!/\.ttc$/i.test(src) || !fs.existsSync(src)) return null;
  const apiRoot = findApiRoot();
  if (!apiRoot) return null;
  return path.join(apiRoot, 'runtime', 'font-cache', 'SourceHanSansSC.otf');
}

/** 确保中文字体已注册（幂等）；返回字体族名。 */
export function ensureFont(): string {
  if (registered) return registered;
  let p = resolveFontPath();
  // TTC 默认取 index 0（JP 字形）；抽出 SC face 单独注册，避免「门」字渲成日文写法。
  const cache = scFontCachePath();
  if (cache) {
    try {
      if (!fs.existsSync(cache)) {
        const buf = fs.readFileSync(p);
        const sc = extractTtcFace(buf, SC_FACE_INDEX);
        if (sc) {
          fs.mkdirSync(path.dirname(cache), { recursive: true });
          fs.writeFileSync(cache, sc);
        }
      }
      p = cache;
    } catch (e) {
      logger.warn(`抽取 SC 字体失败，回退原 TTC：${(e as Error).message}`);
      p = resolveFontPath();
    }
  }
  try {
    if (GlobalFonts.registerFromPath(p, FONT_FAMILY)) {
      registered = FONT_FAMILY;
    } else {
      logger.warn(`中文字体注册失败（${p}），回退 sans-serif —— 中文可能显示为方块`);
      registered = 'sans-serif';
    }
  } catch (e) {
    logger.warn(`中文字体注册异常（${p}）：${(e as Error).message}`);
    registered = 'sans-serif';
  }
  return registered;
}
