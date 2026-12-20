// Vitest 全局 setup：让组件渲染测试能直接挂载 Element Plus 组件（与 main.js 生产装配一致）。
import { config } from '@vue/test-utils';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import * as ElementPlusIconsVue from '@element-plus/icons-vue';
import { createPinia, setActivePinia } from 'pinia';

// 生产代码里有组件在 setup 里直接取 auth store（如机器人控制台按权限收敛推送链接的可见性），
// pinia 必须有活动实例，否则 useAuthStore() 会抛 "no active Pinia"。
// 每个测试文件是独立环境，这里建一个默认（未登录、无权限点）实例；
// 需要特定权限的用例自己 setActivePinia 覆盖。
setActivePinia(createPinia());

// 全局注册 Element Plus + 中文语言包（月份选择器等显示中文），对齐 main.js 的 app.use(ElementPlus)。
config.global.plugins.push([ElementPlus, { locale: zhCn }]);
for (const [key, comp] of Object.entries(ElementPlusIconsVue)) {
  config.global.components[key] = comp;
}

// 生产代码里大量以「裸标识符」调用 ElMessage / ElNotification（挂在 window 上）。
// 测试环境补上占位，避免 ReferenceError。
globalThis.window.ElMessage = () => {};
globalThis.window.ElNotification = () => {};
