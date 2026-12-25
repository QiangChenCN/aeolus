import { Body, Controller, Get, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { AuthService } from '../auth/auth.service.js';
import { DataPermService } from '../auth/data-perm.service.js';
import { requestActor, requestAllowedTeamIds } from '../../common/perm-request.util.js';
import { RidersService } from './riders.service.js';

/**
 * 骑手管理页的数据落库与读库出口（rider_roster 已按骑手明细重设计）。
 *
 *  · GET  /api/riders/detail?keyword=&team=&workStatus=&page=&pageSize=
 *                                                              页面读库展示（view，SQL 层筛选/权限/分页）
 *  · GET  /api/riders/settlement?knightId=                     单独查看结算单价真实值（view，列表仅打码）
 *  · GET  /api/riders/id-number?knightId=                      单独查看证件号完整值（view，档案默认脱敏）
 *  · POST /api/riders                                          手动新增骑手到 rider_roster（config:write）
 */
@Controller('api')
export class RidersController {
  constructor(
    private readonly riders: RidersService,
    private readonly auth: AuthService,
    private readonly dataPerm: DataPermService,
  ) {}

  /** 页面列表：读 rider_roster 新结构，筛选/权限/分页都在 SQL 层。 */
  @RequirePerm('view')
  @Get('riders/detail')
  async detail(
    @Query('keyword') keyword: string,
    @Query('team') team: string,
    @Query('workStatus') workStatus: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string,
    @Req() req: Request,
  ) {
    try {
      return await this.riders.listDetailRows({
        keyword,
        team,
        workStatus,
        page: Number(page) || 1,
        pageSize: Number(pageSize) || 50,
        allowed: requestAllowedTeamIds(this.auth, this.dataPerm, req),
      });
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e) };
    }
  }

  /** 单独查看结算单价真实值（列表只返回打码占位）。 */
  @RequirePerm('view')
  @Get('riders/settlement')
  settlement(@Query('knightId') knightId: string, @Req() req: Request) {
    try {
      return this.riders.settlement(knightId, requestAllowedTeamIds(this.auth, this.dataPerm, req));
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e) };
    }
  }

  /** 单独查看证件号完整值（档案默认展示脱敏值，按需请求）。 */
  @RequirePerm('view')
  @Get('riders/id-number')
  idNumber(@Query('knightId') knightId: string, @Req() req: Request) {
    try {
      return this.riders.idNumber(knightId, requestAllowedTeamIds(this.auth, this.dataPerm, req));
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e) };
    }
  }

  /** 骑手入离职履历：不可变事件流时间线。 */
  @RequirePerm('view')
  @Get('riders/employment-history')
  employmentHistory(
    @Query('knightId') knightId: string,
    @Query('page') page: string,
    @Query('pageSize') pageSize: string,
  ) {
    try {
      return this.riders.employmentHistory(knightId, Number(page) || 1, Number(pageSize) || 20);
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e) };
    }
  }

  /** 手动新增骑手：只写本地 rider_roster，不触发外部取数。 */
  @RequirePerm('config:write')
  @Post('riders')
  create(@Body() body: Record<string, unknown>, @Req() req: Request) {
    try {
      return this.riders.createRider(
        body || {},
        requestAllowedTeamIds(this.auth, this.dataPerm, req),
        requestActor(this.auth, req),
      );
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e) };
    }
  }

  /** 手动编辑/离职：只写本地 rider_roster，不触发外部取数。 */
  @RequirePerm('config:write')
  @Put('riders')
  update(@Body() body: Record<string, unknown>, @Req() req: Request) {
    try {
      return this.riders.updateRider(
        body || {},
        requestAllowedTeamIds(this.auth, this.dataPerm, req),
        requestActor(this.auth, req),
      );
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e) };
    }
  }

  /** CSV 批量更新：按骑手ID幂等更新已有骑手，绝不新增；逐行返回成功/失败明细。 */
  @RequirePerm('config:write')
  @Post('riders/import')
  async importCsv(@Body() body: Record<string, unknown>, @Req() req: Request) {
    try {
      return await this.riders.importRidersCsv(
        body || {},
        requestAllowedTeamIds(this.auth, this.dataPerm, req),
        requestActor(this.auth, req),
      );
    } catch (e) {
      return { ok: false, error: (e as Error).message || String(e) };
    }
  }

}
