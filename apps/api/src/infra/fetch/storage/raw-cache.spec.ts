import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CacheGenerationService } from './cache-generation.service.js';
import { RawCacheService, todayYmd, nowStamp } from './raw-cache.service.js';

/**
 * 原始层落盘的跨语言契约测试。
 *
 * `RawCacheService` 是 `apps/api/runtime/raw/*.json` 的**唯一写入方**，读侧是 Python
 * （`dashboard/standard/cache.load_raw`）。格式一错，Python 计算会静默读到 None
 * （表现为「看板没数据」而不是报错），所以这里把字节级形状钉住；
 * Python 侧对同一形状的消费行为见 `tests/test_data_scope.py`。
 *
 * 2026-12-30 收敛：原始层只剩 `sched` 一种 kind —— 运单落 PG `delivery_realtime` /
 * `delivery_history`，违规落 PG `violation_realtime` / `violation`，都不再有 JSON 落点。
 */
describe('RawCacheService（原始层唯一写入方）', () => {
  let root: string;
  let svc: RawCacheService;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'rawcache-'));
    // 统一契约（paths.ts）通过 env 取仓库根；测试与其共用同一临时根，
    // 否则 production 的 dirs.runtime() 解析出的根与 spec 的 file() 不一致。
    process.env.PROJECT_ROOT = root;
    svc = new RawCacheService(new CacheGenerationService());
  });

  afterEach(() => {
    delete process.env.PROJECT_ROOT;
    fs.rmSync(root, { recursive: true, force: true });
  });

  const file = (kind: string, team: string, date: string) =>
    path.join(root, 'apps', 'api', 'runtime', 'raw', `${kind}_${team}_${date}.json`);
  const read = (kind: string, team: string, date: string) =>
    JSON.parse(fs.readFileSync(file(kind, team, date), 'utf-8'));

  it('路径与字节级格式与 Python save_raw 一致（无缩进、UTF-8 原样）', () => {
    const payload = [{ a: 1, 中文: '值' }];
    expect(svc.saveRaw('sched', '917521136', payload, '2026-09-21')).toBe(true);

    expect(fs.existsSync(file('sched', '917521136', '2026-09-21'))).toBe(true);
    // Python 侧是 json.dump(..., ensure_ascii=False)：不能有缩进、中文不能被转义成 \uXXXX
    expect(fs.readFileSync(file('sched', '917521136', '2026-09-21'), 'utf-8')).toBe(
      JSON.stringify(payload),
    );
    expect(fs.readFileSync(file('sched', '917521136', '2026-09-21'), 'utf-8')).toContain('中文');
  });

  it('空 payload 不写（避免把已有数据冲成空）', () => {
    expect(svc.saveRaw('sched', 't', [], '2026-09-21')).toBe(false);
    expect(svc.saveRaw('sched', 't', {}, '2026-09-21')).toBe(false);
    expect(svc.saveRaw('sched', 't', '', '2026-09-21')).toBe(false);
    expect(svc.saveRaw('sched', 't', null, '2026-09-21')).toBe(false);
    expect(fs.existsSync(file('sched', 't', '2026-09-21'))).toBe(false);
  });

  it('非空 payload 会覆盖旧文件', () => {
    svc.saveRaw('sched', 't', [{ tc: '1', rows: [1, 2] }], '2026-09-21');
    svc.saveRaw('sched', 't', [{ tc: '2', rows: [3] }], '2026-09-21');
    expect(read('sched', 't', '2026-09-21')).toEqual([{ tc: '2', rows: [3] }]);
  });

  it('落盘会递增共享 cache generation（替代旧的 HTTP 失效回调）', async () => {
    const genFile = path.join(root, 'apps', 'api', 'runtime', 'cache-generation.json');
    svc.saveRaw('sched', 't', [{ a: 1 }], '2026-09-21');
    await svc.invalidateResults(['t'], '2026-09-21');
    expect(JSON.parse(fs.readFileSync(genFile, 'utf-8')).teams['t:2026-09-21']).toBe(2);

    await svc.invalidateAll();
    expect(JSON.parse(fs.readFileSync(genFile, 'utf-8')).global).toBe(1);
  });

  it('kind 非法时抛错（与 Python save_raw 的 ValueError 对应）', () => {
    expect(() => svc.saveRaw('nope' as never, 't', [1], '2026-09-21')).toThrow(
      /未知原始数据类型/,
    );
  });

  it('运单 / 违规已无 JSON 原始层 kind（收敛后只接受 sched）', () => {
    expect(() => svc.saveRaw('orders' as never, 't', [{ a: 1 }], '2026-09-21')).toThrow(
      /未知原始数据类型/,
    );
    expect(() => svc.saveRaw('violation' as never, 't', [{ a: 1 }], '2026-09-21')).toThrow(
      /未知原始数据类型/,
    );
  });

  it('todayYmd / nowStamp 用北京时间（UTC+8）', () => {
    // 2026-09-21 16:30 UTC == 2026-09-22 00:30 北京
    const d = new Date('2026-09-21T16:30:00Z');
    expect(todayYmd(d)).toBe('2026-09-22');
    expect(nowStamp(d)).toBe('2026-09-22 00:30:00');
  });
});
