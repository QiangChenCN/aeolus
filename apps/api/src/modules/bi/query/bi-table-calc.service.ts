import { Inject, Injectable } from '@nestjs/common';
import { BizError } from '../../../common/biz.error.js';
import { COMPUTE_PORT, type ComputePort } from '../../compute/compute.port.js';

export type BiTableCalcHeaders = Record<string, string>;

/**
 * 表计算下沉到 Python 8900（重计算归 Python 的分工约定）。
 * 查询行先经 Nest 的 compileQuery + RLS/x-scope 过滤，再把结果交给 Python 做窗口/透视/聚合。
 */
@Injectable()
export class BiTableCalcService {
  constructor(@Inject(COMPUTE_PORT) private readonly compute: ComputePort) {}

  async calc(body: unknown, headers: BiTableCalcHeaders): Promise<unknown> {
    const res = await this.compute.proxy({
      endpoint: '/api/bi/table-calc',
      method: 'POST',
      body,
      headers,
    });
    if (!res.ok) {
      const detail = (res.data as { error?: string } | undefined)?.error;
      throw new BizError(detail || res.error || '表计算失败');
    }
    return res.data;
  }
}
