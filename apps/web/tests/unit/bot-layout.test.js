import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const features = resolve(here, '../../src/features');
const shared = resolve(here, '../../../shared/src');
const read = (p) => readFileSync(resolve(features, p), 'utf-8');
const readShared = (p) => readFileSync(resolve(shared, p), 'utf-8');

// 三页签装配壳位于架构检查豁免的装配点 src/router/，不再属于某个 feature。
const manage = readFileSync(resolve(here, '../../src/router/BotManagementView.vue'), 'utf-8');
const assembly = read('bot-assembly/BotAssemblyView.vue');
const instances = read('bot-instances/BotInstancesView.vue');
const robot = read('bot-robot/BotRobotView.vue');
const botSection = read('bot-console/BotSectionView.vue');
const botDetail = read('bot-console/BotDetailView.vue');
// 动态表单的类型还原与条件求值已抽到共享层（对齐 LangBot 的动态表单逻辑）。
const dynamicForm = readShared('utils/dynamic-form.js');
const botViews = [manage, assembly, instances, robot];

/** 信息架构回归：总览并入诊断、组装归入实例管理，避免出现重复入口与错误指引。 */
describe('Bot 管理信息架构', () => {
  it('仪表盘按原版口径展示执行统计、流量趋势与自检', () => {
    for (const label of ['执行总数', '执行成功率', '运行中', '失败', '执行耗时', 'Token', '活跃会话', '系统状态', '流量概览']) {
      expect(manage).toContain(label);
    }
    expect(manage).toContain('重置筛选');
    expect(manage).toContain('导出数据');
    expect(manage).toContain('刷新数据');
    expect(manage).toContain('运行诊断 · 实例自检');
    expect(manage).toContain('最近事件');
    expect(manage).toContain('<el-collapse>');
    // 管理操作入口不能丢：启停实例、绑定凭据、总开关仍在此处
    expect(manage).toContain('label="总览"');
    expect(manage).toContain('label="实例管理"');
    expect(manage).toContain('label="凭据管理"');
    expect((manage.match(/<el-tab-pane\b/g) || []).length).toBe(3);
  });

  it('总览页不再承担组装，只保留运行状态并给出迁移指引', () => {
    expect(assembly).not.toContain('绑定关系总览');
    expect(assembly).not.toContain('el-select');
    expect(assembly).not.toContain('实例启用');
    expect(assembly).toContain('运行状态');
    expect(assembly).toContain('/bot/manage');
  });

  it('三个内嵌视图不再叠加 padding，独立访问仍保留页面留白', () => {
    const cases = [
      [assembly, 'ba', 'ba-embedded'],
      [instances, 'bi', 'bi-embedded'],
      [robot, 'bc', 'bc-embedded'],
    ];
    for (const [src, base, embeddedClass] of cases) {
      expect(src).toContain(`:class="{ '${embeddedClass}': embedded }"`);
      expect(src).toContain(`.${base} { padding: var(--sp-20); }`);
      expect(src).toContain(`.${embeddedClass} { padding: 0; }`);
    }
  });

  it('实例管理内嵌时不重复渲染标题与引导语，独立访问仍保留', () => {
    expect(instances).toContain('<template v-if="!embedded">');
    expect(instances).toContain('<h1 class="v-title">实例管理</h1>');
    expect(instances).toContain('class="muted bi-lead"');
    expect(instances.indexOf('<h1 class="v-title">'))
      .toBeGreaterThan(instances.indexOf('<template v-if="!embedded">'));
  });

  it('凭据管理内嵌时不重复渲染页面标题，独立访问仍保留', () => {
    expect(robot).toContain('<h1 v-if="!embedded" class="v-title">凭证管理</h1>');
  });

  it('卡片统一使用 el-card，不再各自重复定义卡片外观', () => {
    for (const src of botViews) {
      expect(src).toContain('<el-card');
      expect(src).toContain('shadow="never"');
      expect(src).not.toContain('<section');
      expect(src).not.toContain('background: var(--surface)');
      expect(src).not.toContain('border-radius: var(--r-lg)');
      expect(src).not.toContain('el-card__body');
    }
  });

  it('实例管理成为唯一组装入口，且不再指引到全局配置', () => {
    expect(instances).toContain('绑定凭据分组');
    expect(instances).toContain('@change="(v) => bindBot(row, v)"');
    expect(instances).toContain('credsFor(row)');
    expect(instances).not.toContain('凭据绑定请在「全局配置」完成');
    expect(instances).toContain('组装入口');
  });

  it('实例管理不再设置全天背单门槛，改由考核设置提供', () => {
    expect(instances).not.toContain('全天背单门槛(h)');
    expect(instances).not.toContain('setBotCarryHours');
    expect(instances).toContain('考核设置 → 标准达成设置');
  });

  it('打字效果按渠道能力归到凭据管理，实例管理不再提供', () => {
    expect(instances).not.toContain('label="打字效果"');
    expect(instances).not.toContain('setBotTyping');
    expect(robot).toContain('v-if="typingAvailable"');
    expect(robot).toContain('canCardTyping(credForm.type)');
    expect(robot).toContain('v-model="credForm.aiCardTyping"');
  });

  it('新建机器人在机器人列表右侧详情区直接展示，不使用弹窗', () => {
    const accountsStart = botSection.indexOf('<template v-else-if="section === \'accounts\'">');
    const runnersStart = botSection.indexOf('<template v-else-if="section === \'runners\'">', accountsStart);
    const panelAt = botSection.indexOf('class="bs-create-panel"');
    expect(accountsStart).toBeGreaterThan(-1);
    expect(runnersStart).toBeGreaterThan(accountsStart);
    expect(panelAt).toBeGreaterThan(accountsStart);
    expect(panelAt).toBeLessThan(runnersStart);
    expect(botSection).not.toContain('v-model="createDialog"');
    expect(botSection).toContain('搜索适配器');
    expect(botSection).toContain('bs-adapter-grid');
    expect(botSection).toContain('adapterGroups');
  });

  it('配置项适配器选择可切换，并按 manifest 渲染动态字段', () => {
    expect(botDetail).not.toContain('v-model="draft.adapter" size="default" style="width: 100%" disabled');
    expect(botDetail).toContain('@change="onAdapterChange"');
    expect(botDetail).toContain('configFields');
    expect(botDetail).toContain('adapter_config.extra[f.key]');
  });

  it('配置项按 manifest 唯一渲染字段：内置字段不重复、缺 clientId 的适配器不显示空框', () => {
    // clientId/secret/aiCardTyping 走内置槽位，不能在动态字段循环里再渲染一遍
    expect(botDetail).toContain("filter((f) => !['clientId', 'secret', 'aiCardTyping'].includes(f.key))");
    // 固定输入框改为按清单是否存在来渲染，无 clientId 的适配器不会出现空输入框
    expect(botDetail).toContain('v-if="clientIdField"');
    expect(botDetail).toContain('v-if="secretField"');
    expect(botDetail).not.toContain('{{ clientIdLabel }}');
    expect(botDetail).not.toContain('{{ secretLabel }}');
  });

  it('extra 按 manifest 还原类型，布尔开关不被字符串 "false" 误判为真', () => {
    expect(botDetail).toContain('coerceExtra');
    expect(dynamicForm).toContain("raw === 'true'");
    expect(dynamicForm).toContain('Number.isFinite(n)');
  });
});
