import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { BizError } from '../../common/biz.error.js';
import { RequirePerm } from '../../common/decorators/require-perm.decorator.js';
import { QweatherConfigService, QweatherVerifyResult } from './qweather-config.service.js';
import type { QweatherMasked } from './qweather-config.service.js';
import {
  ForecastBatchItem,
  ForecastPayload,
  StationForecastBatchItem,
  StationForecastInput,
  WeatherForecastService,
} from './weather-forecast.service.js';

/**
 * 天气预报看板接口：
 *  · /forecast 单城取数，/batch 多城限并发取数（有 view 权限即可）；
 *  · /settings* 为和风天气凭证维护（独立 admin:qweather 权限，UI 保存后热生效）。
 */
@Controller('api/weather-forecast')
export class WeatherForecastController {
  constructor(
    private readonly service: WeatherForecastService,
    private readonly cfg: QweatherConfigService,
  ) {}

  @RequirePerm('view')
  @Get('forecast')
  forecast(@Query('city') city?: string, @Query('refresh') refresh?: string): Promise<ForecastPayload> {
    if (!city || !city.trim()) throw new BizError('请指定城市');
    return this.service.getForecast(city, refresh === '1' || refresh === 'true');
  }

  @RequirePerm('view')
  @Post('batch')
  async batch(
    @Body() body: { cities?: string[]; refresh?: boolean | string },
  ): Promise<{ ok: boolean; items: ForecastBatchItem[] }> {
    const cities: string[] = Array.isArray(body && body.cities)
      ? (body as { cities: string[] }).cities
      : [];
    if (!cities.length) throw new BizError('请指定城市列表');
    const refresh = !!(body && (body.refresh === true || body.refresh === 'true' || body.refresh === '1'));
    const items = await this.service.getBatch(cities, refresh);
    return { ok: true, items };
  }

  @RequirePerm('view')
  @Post('station-batch')
  async stationBatch(
    @Body() body: { stations?: StationForecastInput[]; refresh?: boolean | string },
  ): Promise<{ ok: boolean; items: StationForecastBatchItem[] }> {
    const stations: StationForecastInput[] = Array.isArray(body && body.stations)
      ? (body as { stations: StationForecastInput[] }).stations
      : [];
    if (!stations.length) throw new BizError('请指定站点列表');
    const refresh = !!(body && (body.refresh === true || body.refresh === 'true' || body.refresh === '1'));
    const items = await this.service.getStationBatch(stations, refresh);
    return { ok: true, items };
  }

  @RequirePerm('admin:qweather')
  @Get('settings')
  settingsGet(): QweatherMasked {
    return this.cfg.masked();
  }

  @RequirePerm('admin:qweather')
  @Post('settings')
  settingsSave(
    @Body() body: Record<string, unknown>,
    @Req() req: { actor?: string },
  ): { ok: boolean; error?: string } & QweatherMasked {
    const res = this.cfg.save(body || {}, String(req?.actor || ''));
    if (res.ok) this.service.clearCache();
    return res;
  }

  @RequirePerm('admin:qweather')
  @Post('settings/test')
  settingsTest(): Promise<QweatherVerifyResult> {
    return this.cfg.verify();
  }
}
