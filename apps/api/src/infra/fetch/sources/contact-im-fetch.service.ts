import { Injectable } from '@nestjs/common';
import {
  CONTACT_IM_FIELD_GUIDS,
  CONTACT_IM_FIELD_TYPE_MAP,
} from '@aeolus/shared';
import { QuarkCreds, QuarkCredsService } from '../creds/quark-creds.service.js';

/**
 * 电联 & IM 回复看板取数（Quark/Aeolus FBI 报表，reportId=473269）。
 *
 * 数据接口与 EquipmentFetchService 完全一致：WidgetAction（unifiedPivot 透视表）。
 * 凭证（DA cookie / 三件套 token）由 QuarkCredsService 统一兑换 —— 本服务只负责
 * 「构造该报表的 params → POST WidgetAction → 拿回**原始响应体**」。
 *
 * **本服务只取数**：出口是 WidgetAction 的原始响应文本，不做透视表展开、不做列名映射。
 * 解析在调用方侧（`common/quark-report-parse.ts` 的 `parseContactImReport`）。
 *
 * 与装备报表的差异：
 *   · reportId=473269（装备是 860325）；QuarkCredsService.fetch(reportId) 据此取对应 token；
 *   · dataType=unifiedPivot（透视表，componentName=pivot-table），响应结构不同于
 *     unifiedTable，解析单独处理 crossTable 形态；
 *   · 字段 GUID / 条件（日期区间 + 大区 multiSelect）为电联&IM 专属。
 */
export const CONTACT_IM_REPORT_ID = '473269';
export const CONTACT_IM_DATASET_GUID = 77667002;

export const CONTACT_IM_URL =
  'https://quark.alibaba.com/fbi/.json' +
  '?action=report/WidgetAction&event_submit_doGetWidgetData=true' +
  '&componentName=pivot-table&_widgetId=24lbeuxm&_ts_=mvaejtzm';

const CONTACT_IM_WIDGET_ID = '24lbeuxm';
const CONTACT_IM_QUERY_ID = 'mmqqcbwty_ujfzj5';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36 Edg/155.0.0.0';

const HEADERS: Record<string, string> = {
  accept: '*/*',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8,en-US;q=0.7',
  'bx-v': '2.5.37',
  'content-type': 'application/x-www-form-urlencoded',
  origin: 'https://quark.alibaba.com',
  priority: 'u=1, i',
  referer:
    'https://quark.alibaba.com/dashboard/view/report.htm?id=473269&DA_APP_NAME=lpd_meepo_ws',
  'sec-ch-ua': '"Microsoft Edge";v="155", "Chromium";v="155", "Not(A:Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-origin',
  'sec-fetch-storage-access': 'active',
  'user-agent': UA,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class ContactImFetchService {
  constructor(private readonly creds: QuarkCredsService) {}

  /** 构造与浏览器抓包等价的 params（逐字段对照 curl）。 */
  buildPayload(
    reportToken: string,
    secure: string,
    metaTime: string,
    start: string,
    end: string,
    region: string[] = [],
  ): Record<string, any> {
    const ds = CONTACT_IM_DATASET_GUID;
    const cond = (id: string, name: string, value: unknown, valueType: string) => ({
      datasetGuid: ds,
      type: 'condition',
      config: { id, name, value, valueType },
    });
    return {
      widgetId: CONTACT_IM_WIDGET_ID,
      queryId: CONTACT_IM_QUERY_ID,
      dataType: 'unifiedPivot',
      configs: [
        { datasetGuid: ds, type: 'datasetId' },
        { datasetGuid: ds, type: 'count', config: { needCount: true } },
        { datasetGuid: ds, type: 'field', config: { guids: CONTACT_IM_FIELD_GUIDS } },
        // 日期区间（必填）
        cond('wjnxa14p', 'en-wjnxa14p', { start, end }, 'dateTimeRange'),
        // 大区筛选（默认空 = 全部；可传 ['物流华东大区'] 等）
        cond('89wxs35j', 'en-89wxs35j', region, 'multiSelect'),
        cond('fqw59bvk', 'en-fqw59bvk', [], 'multiSelect'),
        cond('vniamld2', 'en-vniamld2', [], 'multiSelect'),
        cond('mmrje8j4m_322sw3', 'en-mmrje8j4m_3vh1da', [], 'multiSelect'),
        cond('bez1jtfa', 'en-bez1jtfa', [], 'multiSelect'),
        { datasetGuid: ds, type: 'drillDownExpandPath', config: { paths: [] } },
        { datasetGuid: ds, type: 'drillDownExpandPath', config: { paths: [] } },
        { datasetGuid: ds, type: 'fieldType', config: { guids: CONTACT_IM_FIELD_TYPE_MAP } },
      ],
      reportIdToken: reportToken,
      secureParams: secure,
      metaTime: metaTime || '2026-07-15 12:18:07',
      needDebugInfo: false,
      reportId: Number(CONTACT_IM_REPORT_ID),
    };
  }

  private async post(
    cookie: string,
    reportToken: string,
    secure: string,
    metaTime: string,
    start: string,
    end: string,
    region: string[],
  ): Promise<string> {
    const payload = this.buildPayload(reportToken, secure, metaTime, start, end, region);
    const body = new URLSearchParams({ params: JSON.stringify(payload) }).toString();
    const url = CONTACT_IM_URL;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...HEADERS, cookie },
        body,
        signal: ctrl.signal,
      });
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  /** 宽松 JSON 解析（供 pollKey 探测用，失败返回 null 而不抛）。 */
  private tryJson(raw: string): any | null {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  /**
   * 一站式取数：拿凭证（按 reportId=473269 取 token）→ POST → 返回**原始响应体**。
   * DA cookie 失效被踢回登录页 → 强制重兑凭证后重试。
   *
   * 出口是 WidgetAction 的原始响应文本（不含任何解析）；调用方自行用
   * `common/quark-report-parse.ts` 的 `parseContactImReport` 展开透视表。
   */
  async fetchRaw(opts: {
    startDate: string;
    endDate: string;
    region?: string[];
    maxAttempts?: number;
    log?: (s: string) => void;
  }): Promise<string> {
    const maxAttempts = opts.maxAttempts ?? 3;
    const log = opts.log ?? (() => undefined);
    const region = opts.region ?? [];
    let lastErr: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let creds: QuarkCreds;
      try {
        creds = await this.creds.fetch(attempt > 1, CONTACT_IM_REPORT_ID);
      } catch (e) {
        lastErr = e;
        log(`  ! 凭证获取失败（第 ${attempt}/${maxAttempts} 次）：${(e as Error).message}`);
        await sleep(attempt * 3000);
        continue;
      }
      const raw = await this.post(
        creds.daCookie,
        creds.reportIdToken,
        creds.secureParams,
        creds.metaTime,
        opts.startDate,
        opts.endDate,
        region,
      );
      if (raw.trimStart().startsWith('<')) {
        lastErr = new Error('WidgetAction 被踢回登录页（DA cookie 失效）');
        log(`  ! ${(lastErr as Error).message}，强制重兑后重试`);
        continue;
      }
      // 异步计算：服务端算不完时返回 {data:{value:null, pollKey}} —— 同一请求重发即可
      // （算完后直接带数据返回）。不等会误判成「该区间无数据」。
      const j = this.tryJson(raw);
      if (j && j.data && j.data.value == null && j.data.pollKey) {
        for (let p = 1; p <= 5; p++) {
          log(`  ! 报表异步计算中（pollKey），${p * 2}s 后重发同一请求（${p}/5）`);
          await sleep(p * 2000);
          const raw2 = await this.post(
            creds.daCookie,
            creds.reportIdToken,
            creds.secureParams,
            creds.metaTime,
            opts.startDate,
            opts.endDate,
            region,
          );
          const j2 = this.tryJson(raw2);
          if (j2 && j2.data && j2.data.value != null) {
            return raw2;
          }
          if (raw2.trimStart().startsWith('<')) break; // 等计算期间会话掉了，交给外层重兑
        }
      }
      if (!j) {
        lastErr = new Error('WidgetAction 响应不是合法 JSON');
        log(`  ! ${(lastErr as Error).message}`);
        continue;
      }
      return raw;
    }
    throw new Error(
      `取数失败（尝试 ${maxAttempts} 次）：${(lastErr as Error)?.message ?? lastErr}`,
    );
  }
}
