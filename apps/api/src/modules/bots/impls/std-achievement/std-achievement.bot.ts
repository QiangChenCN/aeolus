import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Bot, BotReply, BotCheckResult, IncomingMessage } from '../../bot.interface.js';
import { parseQuery } from './parse.js';
import { formatReply } from './format-reply.js';
import { Standard } from './standards.js';
import { RiderQueryService, RiderQueryResult, StdAchievementConfig } from './rider-query.service.js';
import { ConfigService as AppConfigService } from '../../../config/config.service.js';
import { AeolusCookieService } from '../../../../infra/fetch/creds/aeolus-cookie.service.js';

/** 北京时间当前月份 YYYY-MM（运力达成按「月 × 站」取档位）。 */
function bjMonth(): string {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}`;
}

type Candidate = NonNullable<RiderQueryResult['candidates']>[number];

/** 用法提示：LLM 回落中间件据此识别「规则处理器未识别意图」，避免硬编码重复字符串。 */
export const USAGE_HINT = '请 @我 并发送骑手姓名或 ID，例如：张三 / 608652258';

/**
 * 运力达成查询 bot：把旧 Python `dingtalkbot/std-achievement` 的逻辑迁到 Nest。
 * 接收/发送由 dingtalk-stream.gateway 负责（Stream 原生），本类只做「解析→查询→格式化」。
 */
@Injectable()
export class StdAchievementBot implements Bot {
  readonly botId: string = 'std-achievement';
  readonly type: string = 'dingtalk';
  readonly displayName: string = '运力达成查询';
  /** 插件市场展示用的一句话说明。 */
  readonly description: string = '按骑手姓名或 ID 查询所在站点的当月运力达成与档位。';
  /** 插件市场展示用的能力标签。 */
  readonly tags: string[] = ['运力达成', '骑手查询', '报表'];
  private readonly logger = new Logger(StdAchievementBot.name);
  private readonly cfg: StdAchievementConfig;
  /** 同名歧义：记住最近一次给某用户展示的候选，供其回复序号选择（带过期）。 */
  private pending = new Map<string, { candidates: Candidate[]; ts: number }>();
  private static readonly PENDING_TTL_MS = 5 * 60 * 1000;

  constructor(
    private readonly config: ConfigService,
    private readonly riderQuery: RiderQueryService,
    private readonly appConfig: AppConfigService,
    private readonly cookies: AeolusCookieService,
  ) {
    this.cfg = this.loadConfig();
  }

  private loadConfig(): StdAchievementConfig {
    const teamIdsRaw =
      this.config.get<string>('DINGBOT_TEAM_IDS') ||
      '917521130,917521136,917521139';
    const teamIds = teamIdsRaw
      .split(',')
      .map((t) => parseInt(t.trim(), 10))
      .filter((n) => Number.isFinite(n));
    const teamNames: Record<string, string> = {
      '917521130': '黄江镇站',
      '917521136': '长安万科站',
      '917521139': '大岭山大学城站',
    };
    const timeCode = this.config.get<string>('DINGBOT_TIME_CODE') || '140';
    const rosterTtl = parseInt(
      this.config.get<string>('DINGBOT_ROSTER_TTL') || '120',
      10,
    );
    return {
      teamIds,
      teamNames,
      timeCode,
      rosterTtl: Number.isFinite(rosterTtl) ? rosterTtl : 120,
    };
  }

  /**
   * 自检把「能不能查到有效运力」的前置条件一次列清：站点清单、当月考核标准、
   * 风神登录态。管理端「运行诊断 · 实例自检」直接显示，避免只在群里试错。
   * Cookie 只检查文件是否存在，不触发登录/探针（那会有网络副作用）。
   */
  async check(): Promise<BotCheckResult> {
    const problems: string[] = [];
    if (!this.cfg.teamIds.length) problems.push('未配置 DINGBOT_TEAM_IDS');
    const grade = this.gradeStatus();
    if (!grade.teams.length) problems.push(`${grade.month} 考核设置未配置站点档位`);
    const hasCookie = !!this.cookies.get();
    if (!hasCookie) problems.push('风神 Cookie 未就绪（系统设置 → 风神设置 登录）');
    return {
      ok: problems.length === 0,
      detail: problems.length
        ? problems.join('；')
        : `teams=${this.cfg.teamIds.length}, timeCode=${this.cfg.timeCode}, ${grade.month} 考核站点=${grade.teams.length}, 风神 Cookie 已就绪`,
    };
  }

  async diag(): Promise<Record<string, unknown>> {
    const c = await this.check();
    return {
      botId: this.botId,
      ok: c.ok,
      detail: c.detail,
      config: this.cfg,
      grade: this.gradeStatus(),
      cookie: { file: this.cookies.file(), ready: !!this.cookies.get() },
    };
  }

  private gradeStatus(): { month: string; configured: boolean; teams: string[]; defaultCarryMinHours: number | null; expectedTeamIds: string[] } {
    const month = bjMonth();
    const settings = this.appConfig.getStandardGradeSettings(month) as {
      configured?: boolean;
      teams?: Record<string, unknown>;
      default?: { carry_min_hours?: number };
    };
    return {
      month,
      configured: !!settings?.configured,
      teams: Object.keys(settings?.teams || {}),
      defaultCarryMinHours: settings?.default?.carry_min_hours ?? null,
      expectedTeamIds: this.cfg.teamIds.map(String),
    };
  }

  async onMessage(msg: IncomingMessage): Promise<BotReply> {
    const query = parseQuery(msg.rawText);
    if (!query) {
      return {
        kind: 'markdown',
        content: USAGE_HINT,
      };
    }
    const key = msg.senderStaffId || msg.senderId || msg.conversationId;

    // 回复序号：命中上一次同名歧义展示的候选选择（带过期）。
    if (/^\d+$/.test(query.trim()) && key) {
      const pend = this.pending.get(key);
      if (pend && Date.now() - pend.ts < StdAchievementBot.PENDING_TTL_MS) {
        const idx = parseInt(query.trim(), 10) - 1;
        const chosen = idx >= 0 && idx < pend.candidates.length ? pend.candidates[idx] : null;
        if (chosen?.knight_id) {
          this.pending.delete(key);
          return this.runQuery(chosen.knight_id);
        }
      }
      this.pending.delete(key); // 序号无效或已过期，按普通文本继续查
    }

    try {
      const data = await this.riderQuery.query(query, this.cfg);
      const isAmbiguous = data.status === 'ambiguous';
      if (isAmbiguous && data.candidates?.length && key) {
        this.pending.set(key, { candidates: data.candidates, ts: Date.now() });
      }
      // 仅对「查到唯一骑手」的情况做运力等级评定；考核设置未配置 → 直接提示错误
      if (data.status === 'ok') {
        const std = this.resolveStandard(data.team_id);
        if (!std) return this.unconfiguredReply(data.team_id);
        return {
          kind: 'markdown',
          content: formatReply(query, data, true, std.levels, std.carryMinHours),
          title: '查询结果',
          state: 'ok',
        };
      }
      return {
        kind: 'markdown',
        content: formatReply(query, data, true, []),
        title: isAmbiguous ? '请选择骑手' : '查询结果',
        state: isAmbiguous ? 'ambiguous' : (data.status === 'error' ? 'error' : 'ok'),
      };
    } catch (e) {
      this.logger.error('查询异常: ' + (e as Error).message);
      return {
        kind: 'markdown',
        content:
          '⚠️ 查询失败，请稍后重试；若持续失败请联系管理员查看服务日志。',
        title: '查询失败',
        state: 'error',
      };
    }
  }

  /**
   * 读取「实时监控 → 考核设置 → 标准达成设置」中该 (月,站) 的档位与全天背单时长门槛。
   * 站点未参与该月考核时返回 null；门槛缺省/非法按「不考核」处理。
   */
  private resolveStandard(teamId: string | number | null | undefined): {
    levels: Standard[];
    carryMinHours: number;
  } | null {
    if (teamId == null) return null;
    const month = bjMonth();
    const settings = this.appConfig.getStandardGradeSettings(month) as {
      teams?: Record<string, { carry_min_hours?: number }>;
      default?: { carry_min_hours?: number };
    };
    const site = settings.teams?.[String(teamId)];
    if (!site) return null;
    const n = Number(site.carry_min_hours ?? settings.default?.carry_min_hours);
    return {
      levels: this.appConfig.getStandardGradeLevels(month, teamId),
      carryMinHours: Number.isFinite(n) ? Math.max(0, Math.min(24, n)) : 0,
    };
  }

  /** 考核设置未配置时的错误提示。 */
  private unconfiguredReply(teamId: string | number | null | undefined): BotReply {
    const month = bjMonth();
    const tk = teamId != null ? String(teamId) : '未知';
    return {
      kind: 'markdown',
      content:
        `⚠️ 该站点（${tk}）在 ${month} 的「考核设置」中尚未配置运力达成标准（单量/时长要求）。\n` +
        `请先在「系统设置 → 考核设置」中配置对应站点后，再查询骑手运力等级。`,
      title: '未配置考核标准',
      state: 'error',
    };
  }

  /** 按骑手 ID 精确查询并格式化（序号选择 / 直接 ID 查询共用）。 */
  private async runQuery(riderId: string): Promise<BotReply> {
    try {
      const data = await this.riderQuery.query(riderId, this.cfg);
      // 仅对「查到唯一骑手」的情况评级；考核设置未配置 → 直接提示错误
      if (data.status === 'ok') {
        const std = this.resolveStandard(data.team_id);
        if (!std) return this.unconfiguredReply(data.team_id);
        return {
          kind: 'markdown',
          content: formatReply(riderId, data, true, std.levels, std.carryMinHours),
          title: '查询结果',
          state: 'ok',
        };
      }
      return {
        kind: 'markdown',
        content: formatReply(riderId, data, true, []),
        title: data.status === 'error' ? '查询失败' : '查询结果',
        state: data.status === 'error' ? 'error' : 'ok',
      };
    } catch (e) {
      this.logger.error('查询异常: ' + (e as Error).message);
      return {
        kind: 'markdown',
        content:
          '⚠️ 查询失败，请稍后重试；若持续失败请联系管理员查看服务日志。',
        title: '查询失败',
        state: 'error',
      };
    }
  }
}
