import { Injectable } from '@nestjs/common';
import { StdAchievementBot } from './std-achievement.bot';

/**
 * 企业微信版「运力达成查询」实例：复用钉钉版的解析→查询→格式化逻辑，
 * 仅把渠道标记为 wecom，使 channelMismatch 只把企微凭据分发给本实例。
 *
 * 业务逻辑与钉钉版完全一致，差异（收消息/回复）由 wecom-bot.gateway 承担。
 */
@Injectable()
export class WecomStdAchievementBot extends StdAchievementBot {
  override readonly botId = 'std-achievement-wecom';
  override readonly type = 'wecom';
  override readonly displayName = '运力达成查询（企微）';
}
