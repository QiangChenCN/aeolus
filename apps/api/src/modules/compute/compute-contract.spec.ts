import * as fs from 'fs';
import { fileURLToPath } from 'node:url';
import * as path from 'path';

/**
 * 跨语言计算端点契约回归（P4 护栏，Python 侧对称测试见 test_compute_contract.py）。
 *
 * Nest 通过代理命名空间与显式 ComputePort 调用 Python(8900) 的计算端点。
 * 路径改名而忘改 config/compute-contract.json 会让调用静默 404 —— 此测试锁死两侧一致性。
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../../../../..');
const contract = JSON.parse(
  fs.readFileSync(path.join(root, 'config', 'compute-contract.json'), 'utf-8'),
) as {
  nestProxyNamespaces: string[];
  pythonExplicitCompute: string[];
  pythonPostRoutes: string[];
};

describe('跨语言计算端点契约', () => {
  const proxySrc = fs.readFileSync(
    path.join(root, 'apps/api/src/modules/proxy/proxy.controller.ts'), 'utf-8',
  );
  const dtProxySrc = fs.readFileSync(
    path.join(root, 'apps/api/src/modules/delivery-timeout/delivery-timeout-proxy.controller.ts'), 'utf-8',
  );

  it('代理命名空间与契约一致', () => {
    for (const ns of contract.nestProxyNamespaces) {
      if (ns === 'delivery-timeout') {
        expect(dtProxySrc).toContain("@Controller('api/delivery-timeout')");
      } else {
        expect(proxySrc).toMatch(new RegExp(`@Get\\('${ns}/\\{\\*path\\}'\\)`));
      }
    }
  });

  it('显式 ComputePort 调用端点都在契约登记', () => {
    const searchRoots = [
      fs.readFileSync(
        path.join(root, 'apps/api/src/infra/fetch/runners/refresh-runner.service.ts'), 'utf-8',
      ),
      fs.readFileSync(
        path.join(root, 'apps/api/src/modules/bi/scheduler/bi-preagg.service.ts'), 'utf-8',
      ),
      fs.readFileSync(
        path.join(root, 'apps/api/src/modules/bi/query/bi-table-calc.service.ts'), 'utf-8',
      ),
    ].join('\n');
    const allRegistered = [
      ...contract.pythonExplicitCompute,
      ...contract.pythonPostRoutes,
    ];
    // Nest 源码里出现的每个 /api/compute/* 或 /api/bi/* 调用端点都必须已登记在契约中。
    const called = searchRoots.match(/'\/api\/(?:compute|bi)\/[a-z-]+'/g) || [];
    for (const endpoint of called) {
      const literal = endpoint.slice(1, -1); // 去引号
      expect(allRegistered).toContain(literal);
    }
  });
});
