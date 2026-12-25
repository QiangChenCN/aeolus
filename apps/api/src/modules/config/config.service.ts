import { Injectable } from '@nestjs/common';
import { ConfigService as NestConfigService } from '@nestjs/config';
import { TeamsFetchService } from '../../infra/fetch/sources/teams-fetch.service.js';
import { RawCacheService } from '../../infra/fetch/storage/raw-cache.service.js';
import { Allowed, AssessmentTeamsService } from './assessment-teams.service.js';
import { ConfigFileStoreService } from './config-file-store.service.js';
import { PeriodConfigService } from './period-config.service.js';
import { ServiceQualityService } from './service-quality.service.js';
import { StandardGradeService } from './standard-grade.service.js';
import { WeatherLayeringService } from './weather-layering.service.js';

/**
 * 配置层门面（H1）：对外方法签名、错误文案、落盘路径与缓存失效时机全部保持原样。
 * 具体实现按职责拆分到六个可注入服务：
 *   · ConfigFileStoreService   文件 IO / 原子写
 *   · StandardGradeService     标准达成设置（月 × 站点）
 *   · PeriodConfigService      时段配置（月）
 *   · AssessmentTeamsService   考核展示站点
 *   · ServiceQualityService    服务质量目标
 *   · WeatherLayeringService   天气分层设置
 *
 * 构造器仍保留原 (NestConfigService, TeamsFetchService, RawCacheService) 形状，
 * 兼容现有 ConfigModule 与调用方；内部用这三个依赖组装领域服务。
 */
@Injectable()
export class ConfigService {
  private readonly store: ConfigFileStoreService;
  private readonly standardGrade: StandardGradeService;
  private readonly periodConfig: PeriodConfigService;
  private readonly assessmentTeams: AssessmentTeamsService;
  private readonly weatherLayering: WeatherLayeringService;
  private readonly serviceQuality: ServiceQualityService;

  constructor(
    // 保留参数以兼容既有 DI 形状；该依赖本身未被配置读写使用。
    _config: NestConfigService,
    teams: TeamsFetchService,
    rawCache: RawCacheService,
  ) {
    this.store = new ConfigFileStoreService();
    this.standardGrade = new StandardGradeService(this.store, rawCache);
    this.periodConfig = new PeriodConfigService(this.store, rawCache);
    this.assessmentTeams = new AssessmentTeamsService(this.store, teams);
    this.weatherLayering = new WeatherLayeringService(this.store);
    this.serviceQuality = new ServiceQualityService(this.store, rawCache, this.weatherLayering);
  }

  // ------------------------------------------------------------------ 文件 IO
  readStdJson(name: string): any {
    return this.store.readStdJson(name);
  }

  writeStdJson(name: string, obj: unknown): void {
    this.store.writeStdJson(name, obj);
  }

  readRootJson(relPath: string): any {
    return this.store.readRootJson(relPath);
  }

  writeRootJson(relPath: string, obj: unknown): void {
    this.store.writeRootJson(relPath, obj);
  }

  // -------------------------------------------------------------- 标准达成设置
  getStandardGradeSettings(month?: string): unknown {
    return this.standardGrade.getStandardGradeSettings(month);
  }

  getStandardGradeLevels(
    month?: string,
    teamId?: string | number | null,
  ): { level: number; orders: number; hours: number }[] {
    return this.standardGrade.getStandardGradeLevels(month, teamId);
  }

  getStandardGradeParticipating(month?: string): string[] {
    return this.standardGrade.getStandardGradeParticipating(month);
  }

  saveStandardGradeSettings(body: any, user: string): Promise<unknown> {
    return this.standardGrade.saveStandardGradeSettings(body, user);
  }

  // --------------------------------------------------------------- 时段配置
  periodConfigGet(month?: string): unknown {
    return this.periodConfig.periodConfigGet(month);
  }

  periodConfigPost(body: any, user: string): Promise<unknown> {
    return this.periodConfig.periodConfigPost(body, user);
  }

  periodMonthsGet(): unknown {
    return this.periodConfig.periodMonthsGet();
  }

  // ------------------------------------------------------------ 考核展示站点
  asTeamsGet(allowed: Allowed): Promise<unknown> {
    return this.assessmentTeams.asTeamsGet(allowed);
  }

  asTeamsPost(body: any): unknown {
    return this.assessmentTeams.asTeamsPost(body);
  }

  // ------------------------------------------------------------ 服务质量目标
  serviceQualityTargetsGet(month?: string): unknown {
    return this.serviceQuality.serviceQualityTargetsGet(month);
  }

  serviceQualityTargetsPost(user: string, body: any): Promise<unknown> {
    return this.serviceQuality.serviceQualityTargetsPost(user, body);
  }

  // --------------------------------------------------------------- 天气分层
  weatherLayeringGet(month?: string): unknown {
    return this.weatherLayering.weatherLayeringGet(month);
  }

  weatherLayeringPost(user: string, body: any): unknown {
    return this.weatherLayering.weatherLayeringPost(user, body);
  }

  // ============================================================ 对外分发
  /** 是否为「配置端点」（应归 Nest 处理，而非转发 Python）。 */
  isConfigPath(urlPath: string): boolean {
    return [
      '/api/standard/grade-global',
      '/api/service-quality/targets',
      '/api/service-quality/weather',
      '/api/attend-period/config',
      '/api/attend-period/months',
      '/api/delivery-timeout/teams',
      '/api/assessment/teams',
      '/api/im-contact/teams',
    ].includes(urlPath);
  }

  /** 由 ProxyController 在鉴权后调用：按路径分发到对应配置逻辑。 */
  async dispatch(
    method: 'GET' | 'POST',
    urlPath: string,
    body: any,
    query: Record<string, any>,
    user: string,
    allowed: Allowed,
  ): Promise<unknown> {
    const q = (k: string): string | undefined => {
      const v = query[k];
      if (Array.isArray(v)) return v[0];
      return v === undefined || v === null ? undefined : String(v);
    };
    switch (urlPath) {
      case '/api/standard/grade-global':
        return method === 'GET'
          ? this.getStandardGradeSettings(q('month'))
          : this.saveStandardGradeSettings(body, user);
      case '/api/attend-period/config':
        return method === 'GET' ? this.periodConfigGet(q('month')) : this.periodConfigPost(body, user);
      case '/api/attend-period/months':
        return method === 'GET' ? this.periodMonthsGet() : { ok: false, error: '不支持的方法' };
      case '/api/assessment/teams':
        return method === 'GET' ? this.asTeamsGet(allowed) : this.asTeamsPost(body);
      case '/api/service-quality/targets':
        return method === 'GET'
          ? this.serviceQualityTargetsGet(q('month'))
          : this.serviceQualityTargetsPost(user, body);
      case '/api/service-quality/weather':
        return method === 'GET'
          ? this.weatherLayeringGet(q('month'))
          : this.weatherLayeringPost(user, body);
      default:
        return { ok: false, error: '未知配置端点' };
    }
  }
}
