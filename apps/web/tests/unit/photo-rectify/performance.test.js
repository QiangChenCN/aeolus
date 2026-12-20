import { describe, it, expect } from 'vitest';
import { prRectify } from '@aeolus/shared';
import { detectCorners } from '../../../src/features/photo-rectify/algorithms/detect.ts';
import { rectifyImage } from '../../../src/features/photo-rectify/algorithms/rectify.ts';
import { makeQuad, makeTrapezoidRgba } from './synthetic.js';

describe('1920×1080 端到端性能', () => {
  it('自动检测 + 矫正输出相对基准不退化（跨机器/并发稳定）', () => {
    const W = 1920, H = 1080;
    const img = makeTrapezoidRgba(W, H);
    const quad = makeQuad(W, H);
    // 预热 JIT，避免把首次编译计入耗时
    const warm = makeTrapezoidRgba(480, 320);
    detectCorners(warm);
    rectifyImage(warm, makeQuad(480, 320));

    // 3 次取最小值；用同进程、同 CPU 争抢环境下的 rectify 作基准取比值，
    // 消除本地隔离 / CI 多 worker 之间的机器差异（CI 墙钟可能到 1400ms+，但比值稳定）。
    const bench = (fn) => {
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        fn();
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    const base = bench(() => rectifyImage(img, quad));
    let detected = null;
    const total = bench(() => {
      detected = detectCorners(img, true);
      rectifyImage(img, detected.corners || quad);
    });
    expect(detected.ok).toBe(true);
    const ratio = total / base;
    console.log(`[photo-rectify] 检测+矫正 ${total.toFixed(1)}ms / 单次矫正基准 ${base.toFixed(1)}ms = ${ratio.toFixed(1)}x`);
    // 本地隔离约 4x，GitHub Actions 多 worker 争抢时约 7x。
    // 若回退到 4K 全分辨率逐像素跑多档 Canny 会到 20x 以上，故用 12x 作数量级护栏。
    expect(ratio).toBeLessThan(12);
    // CI 多 worker 争抢时 3 次基准 + 3 次端到端需 7s 左右，机器更慢或并发更高时会顶到上限，
    // 这里只放宽墙钟预算（断言本身是比值护栏，与机器快慢无关），避免把负载抖动误报成算法退化。
  }, 60000);

  it('手动模式单次矫正相对基准不退化（bicubic 采样，拖动实时刷新预算）', () => {
    const img = makeTrapezoidRgba(1920, 1080);
    const quad = makeQuad(1920, 1080);
    // 预热 JIT，避免把首次编译计入耗时
    rectifyImage(img, quad);

    // 与端到端用例同理：CI 多 worker 抢 CPU 时单次墙钟会剧烈抖动（实测 502ms 误报），
    // 取 3 次最小值得到算法本身的耗时，再除以同环境基准消除机器差异。
    const bench = (fn) => {
      let best = Infinity;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        fn();
        best = Math.min(best, performance.now() - t0);
      }
      return best;
    };
    // 基准用最轻量的双线性采样，与被测的 bicubic 同环境、同图尺寸，只差插值算法。
    const base = bench(() => prRectify(img, quad, { interpolation: 'bilinear' }));
    const bicubic = bench(() => rectifyImage(img, quad));
    const ratio = bicubic / base;
    console.log(`[photo-rectify] bicubic ${bicubic.toFixed(1)}ms / bilinear 基准 ${base.toFixed(1)}ms = ${ratio.toFixed(1)}x`);
    // bicubic 走 Catmull-Rom 4×4 邻域，比 bilinear 慢，本地稳定约 3.3–3.7x。
    // 用 8x 作护栏：既留足跨机器/并发余量，又能拦截回退到 O(n²) 实现的数量级退化（届时 >20x）。
    expect(ratio).toBeLessThan(8);
    // 同上：墙钟预算放宽，护栏看的是比值而非绝对耗时。
  }, 60000);
});
