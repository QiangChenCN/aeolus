import { Injectable } from '@nestjs/common';
import { RiderRosterDetailStoreService } from './rider-roster-detail-store.service.js';
import { RiderImportService, RiderImportResult } from './rider-import.service.js';
import { RiderEmploymentHistoryService } from './rider-employment-history.service.js';

/**
 * 骑手管理页业务层。
 *
 * 骑手数据完全由本地维护（手动新增/编辑、CSV 导入），不再从上游取数；
 * 这里只编排本地 rider_roster 的增删改读与入离职履历查询。
 */
@Injectable()
export class RidersService {
  constructor(
    private readonly details: RiderRosterDetailStoreService,
    private readonly importService: RiderImportService,
    private readonly history: RiderEmploymentHistoryService,
  ) {}

  /** 手动新增骑手：只写本地 rider_roster，不触发外部取数。 */
  createRider(data: Record<string, unknown>, allowed: Set<string> | null = null, actor = '') {
    return this.details.create(data, allowed, actor);
  }

  /** 手动编辑/离职：写当前态并追加生命周期事件，不触发外部取数。 */
  updateRider(data: Record<string, unknown>, allowed: Set<string> | null = null, actor = '') {
    return this.details.update(data, allowed, actor);
  }

  /** CSV 批量更新：按骑手ID幂等匹配，只更新已有骑手，不新增。 */
  importRidersCsv(
    input: Record<string, unknown>,
    allowed: Set<string> | null = null,
    actor = '',
  ): Promise<RiderImportResult> {
    return this.importService.importCsv(input, allowed, actor);
  }

  /** 骑手入离职履历时间线。 */
  employmentHistory(knightId: string, page = 1, pageSize = 20) {
    return this.history.list({ knightId, page, pageSize });
  }

  /** 单独查看结算单价真实值（列表只返回打码占位）。 */
  settlement(knightId: string, allowed: Set<string> | null = null) {
    return this.details.settlement(knightId, allowed);
  }

  /** 单独查看证件号完整值（列表/档案默认展示脱敏值）。 */
  idNumber(knightId: string, allowed: Set<string> | null = null) {
    return this.details.idNumber(knightId, allowed);
  }

  /** 骑手管理页列表：读 rider_roster 新结构，筛选/权限/分页都在 SQL 层。 */
  listDetailRows(opts: {
    keyword?: string;
    team?: string;
    workStatus?: string;
    page?: number;
    pageSize?: number;
    allowed?: Set<string> | null;
  }) {
    return this.details.list(opts);
  }
}
