import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ValidationPipe, type ArgumentMetadata } from '@nestjs/common';
import { BotConfigService } from './bot-config.service.js';
import { UpdateBotDefinitionDto } from './bot.dto.js';

/**
 * 会话监控「设为管理员」的保存链路：HTTP body → 全局 ValidationPipe 白名单 → updateBot 落盘。
 *
 * 前端提交的是接口回传的原样 command_settings，里面带着本项目内部的 camelCase 键
 * groupBypassRespondRules；全局管道开了 forbidNonWhitelisted，白名单不放行就直接 400
 * （表现是「设为管理员」报错、机器人配置页保存也报错）。
 *
 * 这里锁住三件事：
 *   ① 两种键名（上游下划线 / 本项目驼峰）都能过白名单；
 *   ② 真正未知的键仍被拒（白名单不放水）；
 *   ③ 过了校验之后，管理员真的落库，且不波及其它配置。
 */

/** 与 main.ts 的全局管道同参（白名单 + 自动转换 + 未知字段拒绝）。 */
const PIPE_OPTIONS = { whitelist: true, transform: true, forbidNonWhitelisted: true };
const BODY_META: ArgumentMetadata = { type: 'body', metatype: UpdateBotDefinitionDto };

describe('会话监控：切换管理员的保存链路', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aeolus-admin-'));
  const configFile = path.join(root, 'apps', 'api', 'config', 'bot_config.json');
  const nest = { get: (key: string) => (key === 'PROJECT_ROOT' ? root : undefined) } as never;

  /** 写真实配置文件：command_settings 用落库口径（camelCase）。 */
  const writeConfig = () => {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify({
      version: 3,
      botEnabled: true,
      overrides: { 'bot-a': { credentialsRef: 'ding', enabled: true } },
      credentials: [
        { id: 'ding', label: '主号', clientId: 'k', secret: 's', enabled: true, type: 'dingtalk' },
      ],
      bots: [{
        id: 'bot-a',
        name: '机器人A',
        description: '',
        adapter: 'dingtalk',
        enable: true,
        adapter_config: { type: 'dingtalk', clientId: 'k', secret: 's' },
        command_settings: { enabled: true, prefixes: ['/'], groupBypassRespondRules: true, builtin: {} },
        event_bindings: [],
        message_policy: {},
        sensitive_words: [],
      }],
    }));
  };

  beforeEach(() => writeConfig());
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('前端回传的驼峰键能过白名单（修复前这里直接 400）', async () => {
    const pipe = new ValidationPipe(PIPE_OPTIONS);
    const body = await pipe.transform(
      {
        command_settings: {
          enabled: true,
          prefixes: ['/'],
          groupBypassRespondRules: true,
          builtin: {},
          admins: ['u1'],
        },
      },
      BODY_META,
    );
    expect(body.command_settings.admins).toEqual(['u1']);
    expect(body.command_settings.groupBypassRespondRules).toBe(true);
  });

  it('上游口径的下划线键同样能过白名单', async () => {
    const pipe = new ValidationPipe(PIPE_OPTIONS);
    const body = await pipe.transform(
      { command_settings: { group_bypass_respond_rules: false, admins: ['u1'] } },
      BODY_META,
    );
    expect(body.command_settings.group_bypass_respond_rules).toBe(false);
  });

  it('真正未知的键仍被拒（白名单不放水）', async () => {
    const pipe = new ValidationPipe(PIPE_OPTIONS);
    await expect(
      pipe.transform({ command_settings: { admins: ['u1'], 乱写字段: 1 } }, BODY_META),
    ).rejects.toThrow();
  });

  it('过了校验之后管理员真的落库，且只提交一个键不影响其它配置', async () => {
    const cfg = new BotConfigService(nest);
    const pipe = new ValidationPipe(PIPE_OPTIONS);
    const body = await pipe.transform(
      {
        command_settings: {
          enabled: true,
          prefixes: ['/'],
          groupBypassRespondRules: true,
          builtin: {},
          admins: ['u1'],
        },
      },
      BODY_META,
    );
    cfg.updateBot('bot-a', body as never);

    const stored = JSON.parse(fs.readFileSync(configFile, 'utf-8'));
    expect(stored.bots[0].command_settings.admins).toEqual(['u1']);
    expect(stored.bots[0].command_settings.groupBypassRespondRules).toBe(true);
    // 只提交 command_settings 的保存，不该把其它配置带偏。
    expect(stored.bots[0].name).toBe('机器人A');
    expect(stored.bots[0].adapter).toBe('dingtalk');
    expect(cfg.getBot('bot-a')!.command_settings!.admins).toEqual(['u1']);
  });

  it('两个键名同时给出时按上游口径（下划线）为准', () => {
    const cfg = new BotConfigService(nest);
    cfg.updateBot('bot-a', {
      command_settings: { group_bypass_respond_rules: false, groupBypassRespondRules: true },
    } as never);
    expect(cfg.getBot('bot-a')!.command_settings!.groupBypassRespondRules).toBe(false);
  });
});
