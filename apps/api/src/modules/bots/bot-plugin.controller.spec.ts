import { Test } from '@nestjs/testing';
import { MetadataScanner, Reflector } from '@nestjs/core';
import { BotConfigService } from './bot-config.service.js';
import { BotPluginService } from './bot-plugin.service.js';
import { BotPluginController } from './bot-plugin.controller.js';
import { REQUIRE_PERM_KEY } from '../../common/decorators/require-perm.decorator.js';

/**
 * 插件市场端点：装配、权限声明与参数校验。
 *
 * 权限自检很关键：AccessGuard 启动时会扫描所有控制器方法，
 * 任何一个路由漏了 @RequirePerm 都会导致服务起不来。
 */
describe('BotPluginController', () => {
  const scanner = new MetadataScanner();
  const reflector = new Reflector();

  it('每个路由方法都声明了权限', () => {
    const methods = scanner.getAllMethodNames(BotPluginController.prototype);
    expect(methods.length).toBeGreaterThan(0);
    for (const name of methods) {
      const fn = (BotPluginController.prototype as never as Record<string, () => unknown>)[name];
      expect(typeof fn).toBe('function');
      const perm = reflector.get<string>(REQUIRE_PERM_KEY, fn);
      expect(perm).toBe('admin:bot');
    }
  });

  it('装配后可调用：列表、安装、启停、卸载都落到服务上', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BotPluginController],
      providers: [
        {
          provide: BotConfigService,
          useValue: {
            getBot: () => ({ id: 'bot-a', event_bindings: [] }),
            updateBot: jest.fn(),
          },
        },
        {
          provide: BotPluginService,
          useValue: {
            list: jest.fn(() => [{ id: 'p1', installed: false }]),
            install: jest.fn(() => ({ id: 'p1', installed: true })),
            uninstall: jest.fn(() => ({ removed: 1 })),
            setEnabled: jest.fn(() => ({ id: 'p1', installed: true, enabled: true })),
          },
        },
      ],
    }).compile();

    const ctrl = moduleRef.get(BotPluginController);
    expect((await ctrl.list('bot-a')).plugins).toHaveLength(1);
    expect((await ctrl.install('p1', { botId: 'bot-a' })).plugin.installed).toBe(true);
    expect((await ctrl.setEnabled('p1', { botId: 'bot-a', enabled: true })).plugin.enabled).toBe(true);
    expect((await ctrl.uninstall('p1', 'bot-a')).removed).toBe(1);
    await moduleRef.close();
  });

  it('缺 botId 时返回 400', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [BotPluginController],
      providers: [
        { provide: BotConfigService, useValue: {} },
        { provide: BotPluginService, useValue: { list: () => [] } },
      ],
    }).compile();
    const ctrl = moduleRef.get(BotPluginController);
    // 参数校验是同步抛出的（控制器方法本身不是 async）。
    expect(() => ctrl.install('p1', {})).toThrow('缺少 botId');
    expect(() => ctrl.uninstall('p1', undefined)).toThrow('缺少 botId');
    expect(() => ctrl.setEnabled('p1', { botId: 'bot-a' })).toThrow('缺少 enabled');
    await moduleRef.close();
  });
});
