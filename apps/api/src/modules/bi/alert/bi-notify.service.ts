import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DingtalkService } from '../../dingtalk/dingtalk.service.js';

export interface BiNotifyChannels {
  dingtalk?: { group?: string };
  webhook?: { url?: string };
  email?: { to?: string[] | string };
}

export interface BiNotifyPayload {
  title: string;
  text: string;
  data?: Record<string, unknown>;
  attachmentPath?: string;
}

export interface BiNotifyOutcome {
  sent: string[];
  failed: string[];
}

async function postJson(url: string, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

/** BI 通知适配器：钉钉（复用 DingtalkService）、通用 Webhook、邮件网关（Webhook 形式）。 */
@Injectable()
export class BiNotifyService {
  private readonly logger = new Logger(BiNotifyService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly dingtalk: DingtalkService,
  ) {}

  async send(channels: BiNotifyChannels | null | undefined, payload: BiNotifyPayload): Promise<BiNotifyOutcome> {
    const result: BiNotifyOutcome = { sent: [], failed: [] };
    const ch = channels || {};
    const text = `### ${payload.title}\n\n${payload.text}`;

    if (ch.dingtalk?.group) {
      try {
        await this.dingtalk.sendMessage({ group: String(ch.dingtalk.group), text });
        if (payload.attachmentPath) {
          await this.dingtalk.sendFile({ group: String(ch.dingtalk.group), file: payload.attachmentPath });
        }
        result.sent.push('dingtalk');
      } catch (e) {
        result.failed.push(`dingtalk: ${(e as Error).message}`);
      }
    }

    const webhookUrl = String(ch.webhook?.url || this.config.get<string>('BI_WEBHOOK_URL') || '');
    if (webhookUrl) {
      try {
        await postJson(webhookUrl, { title: payload.title, text: payload.text, data: payload.data || {} });
        result.sent.push('webhook');
      } catch (e) {
        result.failed.push(`webhook: ${(e as Error).message}`);
      }
    }

    const to = Array.isArray(ch.email?.to) ? ch.email!.to! : ch.email?.to ? [ch.email.to] : [];
    if (to.length) {
      const emailUrl = String(this.config.get<string>('BI_EMAIL_WEBHOOK_URL') || '');
      if (!emailUrl) {
        result.failed.push('email: 未配置 BI_EMAIL_WEBHOOK_URL');
      } else {
        try {
          await postJson(emailUrl, {
            to,
            subject: payload.title,
            text: payload.text,
            data: payload.data || {},
          });
          result.sent.push('email');
        } catch (e) {
          result.failed.push(`email: ${(e as Error).message}`);
        }
      }
    }

    if (result.failed.length) {
      this.logger.warn(`BI 通知部分失败：${result.failed.join('; ')}`);
    }
    return result;
  }
}
