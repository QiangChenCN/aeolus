import * as fs from 'fs';
import { fileURLToPath } from 'node:url';
import * as path from 'path';

/**
 * 跨语言字典契约护栏（NestJS 侧）。
 *
 * 背景：运单/违规/IM 报表的「多键兼容取值集合」与「中英双键映射」原先散落在
 * apps/api 与 services/compute 两侧各抄一份，任一侧改口径、另一侧没跟上，
 * 两个看板就对不上同一批数据。现统一收敛到
 * `<repo>/packages/shared/src/dicts/*.json`，两端各有一层只读派生
 * （TS：packages/shared/src/dicts/*.ts；Python：services/compute/analytics/core/field_dicts.py）。
 *
 * 本用例确保：
 *  1. 事实源 JSON 的关键值不被误改（改口径必须同时改两端派生）；
 *  2. apps/api 各模块不再把候选键组硬编码回去（防止有人抄回来造成漂移）。
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const DICTS_DIR = path.join(REPO_ROOT, 'packages', 'shared', 'src', 'dicts');

function loadDict(name: string): any {
  return JSON.parse(fs.readFileSync(path.join(DICTS_DIR, name), 'utf-8'));
}

function readApi(rel: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, 'apps', 'api', 'src', rel), 'utf-8');
}

describe('共享字典事实源（packages/shared/src/dicts）', () => {
  it('落库去重的三套口径各自独立（合并会改变去重行为）', () => {
    const keys = loadDict('field-keys.json');
    expect(keys.deliveryStore.orderNoKeys).toEqual([
      'trackingId',
      '运单id',
      'platformTrackingId',
      '订单号',
      'platformMerchantSeq',
      'orderNo',
      'merchantOrderSerial',
    ]);
    expect(keys.deliveryStore.teamKeys).toEqual(['teamId', '站点id', '团队ID']);
    expect(keys.assessmentDetailStore.orderNoKeys).toEqual([
      'trackingId',
      '运单id',
      'platformTrackingId',
      '订单号',
      'orderNo',
      'orderId',
    ]);
    expect(keys.deliveryDetailStore).toBeUndefined();
    expect(keys.deliveryTimeoutStore.orderNoKeys).toEqual([
      'platformTrackingId',
      'trackingId',
      'platformMerchantSeq',
      'orderNo',
      '订单号',
      'merchantOrderSerial',
      '运单id',
    ]);
    // 三套集合互不相同 —— 若被合并成同一份，测试即失败
    expect(keys.assessmentDetailStore.orderNoKeys).not.toEqual(
      keys.deliveryStore.orderNoKeys,
    );
    expect(keys.deliveryTimeoutStore.orderNoKeys).not.toEqual(
      keys.deliveryStore.orderNoKeys,
    );
  });

  it('Quark/FBI 473269 字段表的中文名逐字锁定', () => {
    const quark = loadDict('quark-im-fields.json');
    const labels: Record<string, string> = {};
    for (const f of quark.fields) if (f.py) labels[f.py] = f.label;
    expect(labels.F_DATE).toBe('送达日期');
    expect(labels.F_TEAM_ID).toBe('站点id');
    expect(labels.F_RIDER_ID).toBe('骑手id');
    expect(labels.F_IM_REPLY_CNT).toBe('IM及时回复单量');
    expect(quark.countFieldPyNames).toEqual([
      'F_IM_REPLY_CNT',
      'F_IM_CONSULT_CNT',
      'F_CALL_EXCLUDED',
      'F_AFTER_EXCLUDE_ORDERS',
      'F_VALID_CALL_ORDERS',
    ]);
  });
});

describe('apps/api 不得再硬编码候选键组（必须引用 @aeolus/shared）', () => {
  const cases: Array<{ file: string; forbidden: string[] }> = [
    {
      file: 'modules/delivery/delivery-store.service.ts',
      forbidden: ['ORDER_NO_KEYS = [', 'TEAM_KEYS = ['],
    },
    {
      file: 'modules/assessment/assessment-detail-store.service.ts',
      forbidden: ['ORDER_NO_KEYS = [', 'TEAM_KEYS = ['],
    },
    {
      file: 'modules/delivery-timeout/delivery-timeout-orders-store.service.ts',
      forbidden: ['ORDER_NO_KEYS = [', 'TEAM_KEYS = ['],
    },
    {
      file: 'modules/tasks/pipelines/standard-broadcast.compute.ts',
      forbidden: [
        'RIDER_ID_KEYS = [',
        'RIDER_NAME_KEYS = [',
        'TEAM_KEYS = [',
        'ACCEPT_KEYS = [',
        'CREATE_KEYS = [',
      ],
    },
    {
      file: 'modules/riders/rider-import.service.ts',
      forbidden: [
        "const ID_LABEL = '",
        'READ_ONLY_LABELS = new Set([',
        'DATE_LABELS = new Set([',
        "'在职': '1'",
      ],
    },
    {
      file: 'modules/tasks/pipelines/appeal-reminder.pipeline.ts',
      forbidden: ['const APPEAL_COLS = ['],
    },
    {
      file: 'modules/im-contact/im-contact-fetch.service.ts',
      forbidden: [
        'INDICATOR_FIELDS = [',
        'COUNT_FIELDS = new Set([',
        'RATE_FIELDS = new Set([',
        'REQUIRED_DIMS = [',
      ],
    },
    {
      file: 'modules/bi/datasource/bi-datasource-adapter.ts',
      forbidden: ['const EN2CN: Record<string, string> = Object.fromEntries('],
    },
  ];

  for (const c of cases) {
    it(c.file, () => {
      const src = readApi(c.file);
      for (const frag of c.forbidden) {
        expect(src).not.toContain(frag);
      }
      expect(src).toContain("from '@aeolus/shared'");
    });
  }
});
