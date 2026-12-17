import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BotConfigService, SECRET_MASK, normalizeChannelType } from './bot-config.service';

/** 统一配置仓库：迁移、脱敏回显、占位恢复、未实现渠道拒写。 */
describe('BotConfigService', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-bot-config-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const runtimeFile = path.join(root, 'apps', 'api', 'runtime', 'bot_manifest.json');

  beforeAll(() => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.mkdirSync(path.dirname(runtimeFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      botEnabled: true,
      credentials: [{ id: 'ding', label: '主号', clientId: 'app-key', secret: 's3cr3t', enabled: true, type: 'dingtalk' }],
    }));
    // 旧版独立 overrides 文件，启动时必须被迁移进统一配置。
    fs.writeFileSync(runtimeFile, JSON.stringify({ overrides: { 'std-achievement': { enabled: false, queryTimeout: 42, credentialsRef: 'ding', aiCardTyping: false } } }));
    svc = new BotConfigService(nest);
  });

  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as any;
  let svc: BotConfigService;

  it('迁移旧 runtime overrides，并把实例级打字开关迁到凭据分组', () => {
    expect(svc.getOverride('std-achievement')).toEqual({ enabled: false, queryTimeout: 42, credentialsRef: 'ding' });
    const onDisk = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    expect(onDisk.version).toBe(2);
    expect(onDisk.overrides['std-achievement'].queryTimeout).toBe(42);
    expect(onDisk.overrides['std-achievement'].aiCardTyping).toBeUndefined();
    expect(onDisk.credentials[0].aiCardTyping).toBe(false);
    expect(svc.listGroups()[0].aiCardTyping).toBe(false);
  });

  it('凭据对外脱敏，只回显占位符', () => {
    const view = svc.listGroups()[0];
    expect(view.hasSecret).toBe(true);
    expect(view.secretMask).toBe(SECRET_MASK);
    expect(JSON.stringify(view)).not.toContain('s3cr3t');
  });

  it('编辑其他字段时 ****** 恢复原 secret，不会清空', () => {
    svc.saveGroups([{ id: 'ding', label: '改名', clientId: 'app-key', secret: SECRET_MASK, enabled: true, type: 'dingtalk' }] as any);
    expect(svc.getGroup('ding')?.secret).toBe('s3cr3t');
    expect(svc.listGroups()[0].label).toBe('改名');
  });

  it('未实现的渠道拒绝保存，避免配置后静默无连接', () => {
    expect(() => svc.saveGroups([{ id: 'fs', clientId: 'app', secret: 'x', type: 'feishu' }] as any))
      .toThrow(/暂未支持/);
  });

  it('渠道归一兼容老数据', () => {
    expect(normalizeChannelType(undefined)).toBe('dingtalk');
    expect(normalizeChannelType(' wecom ')).toBe('wecom');
  });

  it('不支持 stream 的渠道不落盘也不回显打字开关', () => {
    const views = svc.saveGroups([
      { id: 'ding', clientId: 'app-key', secret: SECRET_MASK, enabled: true, type: 'dingtalk', aiCardTyping: false },
      { id: 'wc', clientId: 'bot-id', secret: 'x', enabled: true, type: 'wecom', aiCardTyping: true },
    ] as any);
    expect(views.find((v) => v.id === 'ding')?.aiCardTyping).toBe(false);
    expect(views.find((v) => v.id === 'wc')?.aiCardTyping).toBe(false);
    const onDisk = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    expect('aiCardTyping' in onDisk.credentials.find((c: any) => c.id === 'wc')).toBe(false);
  });
});
