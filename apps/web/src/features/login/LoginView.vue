<template>
  <div class="login-page">
    <div class="login-stage">
      <div class="login-card">
        <!-- 左侧品牌区 -->
        <aside class="login-brand">
          <div class="lb-inner">
            <div class="lb-head">
              <img class="lb-logo" src="@shared-ui/assets/aeolus-workbench.svg" alt="Aeolus" />
              <div>
                <h1 class="lb-title">Aeolus WorkBench</h1>
                <p class="lb-tag">一站式任务编排与数据看板</p>
              </div>
            </div>
            <ul class="lb-feats">
              <li><el-icon><List /></el-icon> 任务编排与运行</li>
              <li><el-icon><DataLine /></el-icon> 业务数据看板</li>
              <li><el-icon><ChatDotRound /></el-icon> 机器人接入</li>
            </ul>
            <p class="lb-foot"><el-icon><Lock /></el-icon> 登录即进入受保护的工作区</p>
          </div>
        </aside>

        <!-- 右侧表单区 -->
        <section class="login-form">
          <h1 class="lf-title">登录</h1>

        <el-alert
          v-if="error"
          class="lf-alert"
          :title="error"
          type="error"
          :closable="false"
          show-icon
        />

        <el-alert
          v-if="dt.dtStatus === 'binding'"
          class="lf-alert"
          :title="dt.dtMessage"
          type="info"
          :closable="false"
          show-icon
        />
        <el-alert
          v-else-if="dt.dtStatus === 'bound'"
          class="lf-alert"
          :title="dt.dtMessage"
          type="success"
          :closable="false"
          show-icon
        />
        <el-alert
          v-else-if="dt.dtStatus === 'logging'"
          class="lf-alert"
          title="正在通过钉钉自动登录…"
          type="info"
          :closable="false"
          show-icon
        />
        <el-alert
          v-else-if="dt.dtStatus === 'unbound'"
          class="lf-alert"
          :title="dt.dtMessage"
          type="warning"
          :closable="false"
          show-icon
        />
        <el-alert
          v-else-if="dt.dtStatus === 'failed'"
          class="lf-alert"
          :title="dt.dtMessage"
          type="warning"
          :closable="false"
          show-icon
        />

        <el-form label-position="top" @submit.prevent="submit">
          <el-form-item label="用户名">
            <el-input
              v-model="username"
              size="large"
              placeholder="请输入用户名"
              :prefix-icon="User"
              autofocus
              :disabled="loading || step === 'mfa'"
              @keyup.enter="submit"
            />
          </el-form-item>
          <el-form-item label="密码">
            <el-input
              v-model="password"
              size="large"
              type="password"
              show-password
              placeholder="请输入密码"
              :prefix-icon="Lock"
              :disabled="loading || step === 'mfa'"
              @keyup.enter="submit"
            />
          </el-form-item>

          <!-- 图形验证码：连续失败达阈值后出现，防脚本撞库 -->
          <el-form-item v-if="captchaSvg" label="图形验证码">
            <div class="lf-captcha">
              <img class="lf-captcha-img" :src="captchaSrc" alt="图形验证码" @click="loadCaptcha" />
              <el-input
                v-model="captchaCode"
                size="large"
                placeholder="请输入图片中的数字"
                maxlength="6"
                class="lf-captcha-input"
                :disabled="loading"
                @keyup.enter="submit"
              />
            </div>
          </el-form-item>

          <!-- 第二因子：动态口令或一次性恢复码 -->
          <template v-if="step === 'mfa'">
            <el-form-item label="动态验证码">
              <el-input
                v-model="mfaCode"
                size="large"
                placeholder="请输入验证器 App 的 6 位动态码"
                maxlength="20"
                class="lf-captcha-input"
                :disabled="loading"
                @keyup.enter="submit"
              />
            </el-form-item>
            <el-form-item>
              <el-checkbox v-model="useRecovery">使用一次性恢复码登录</el-checkbox>
            </el-form-item>
          </template>

          <div class="lf-remember">
            <el-checkbox v-model="remember">记住我</el-checkbox>
          </div>
          <div class="lf-actions">
            <el-button
              type="primary"
              size="large"
              class="lf-btn"
              :loading="loading"
              @click="submit"
            >{{ step === 'mfa' ? '验证并登录' : '登录' }}</el-button>

            <el-button
              v-if="step === 'mfa'"
              size="large"
              class="lf-btn"
              :disabled="loading"
              @click="step = 'credentials'; mfaCode = ''; error = ''"
            >返回</el-button>

            <!-- 仅在非钉钉环境（普通浏览器）显示：钉钉容器内统一走 JSAPI 免登，
                 不再额外给出 OAuth2 授权入口（扫码登录按钮对手机端无意义）。 -->
            <el-button
              v-if="dt.dtEnabled && !dt.inDingtalk && step !== 'mfa'"
              size="large"
              class="lf-btn lf-btn--ding"
              :icon="ChatDotRound"
              @click="dt.openOauth"
            >使用钉钉扫码登录</el-button>
          </div>
        </el-form>

        <p class="lf-hint">
          登录即代表您同意相关使用规范。<br />
          如忘记密码或无法登录，请联系系统管理员。
        </p>
        </section>
      </div>
    </div>
    <footer class="login-footer">
      <span>Aeolus WorkBench</span>
      <span class="login-footer-sep">·</span>
      <span>© 2026 内部工具，仅供团队使用</span>
      <BeianInfo />
    </footer>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { User, Lock, List, DataLine, ChatDotRound } from '@element-plus/icons-vue';
import { useAuthStore } from '@shared/stores/auth.js';
import { fetchCaptcha } from '@shared/api/auth.js';
import { useDingtalkLogin } from '@shared/composables/useDingtalkLogin.js';
import BeianInfo from '../../components/layout/BeianInfo.vue';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const username = ref('');
const password = ref('');
const remember = ref(false);
const loading = ref(false);
const error = ref('');

// 登录分两步：'credentials' 账号密码 → 'mfa' 动态口令
const step = ref('credentials');
const mfaToken = ref('');
const mfaCode = ref('');
const useRecovery = ref(false);
// 图形验证码：连续失败达阈值后由后端要求，此时前端取一张码
const captchaId = ref('');
const captchaSvg = ref('');
const captchaCode = ref('');

/** SVG 转 data URI 放进 <img>：避免 v-html 注入面。 */
const captchaSrc = computed(() => {
  if (!captchaSvg.value) return '';
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(captchaSvg.value)))}`;
});

async function loadCaptcha() {
  try {
    const r = await fetchCaptcha();
    captchaId.value = r.id || '';
    captchaSvg.value = r.svg || '';
    captchaCode.value = '';
  } catch (e) {
    error.value = e.message || '验证码加载失败';
  }
}

// 钉钉免登 / 绑定逻辑与移动端共用，跳转落点由各端自行决定
const dt = useDingtalkLogin({
  query: route.query,
  onSuccess: () => {
    router.replace(auth.mustChange ? '/settings/profile' : redirectTarget());
  },
});

function redirectTarget() {
  return typeof route.query.redirect === 'string' && route.query.redirect
    ? route.query.redirect
    : '/';
}

async function submit() {
  error.value = '';
  if (step.value === 'mfa') return submitMfa();
  if (!username.value || !password.value) { error.value = '请输入用户名和密码'; return; }
  loading.value = true;
  try {
    const r = await auth.signin(username.value, password.value, remember.value, {
      captchaId: captchaId.value || undefined,
      captchaCode: captchaCode.value || undefined,
    });
    // 需要图形验证码：取一张码让用户补填（密码还没被接受）
    if (r && r.captcha_required) {
      error.value = '连续登录失败次数过多，请输入图形验证码';
      await loadCaptcha();
      return;
    }
    // 需要第二因子：转入动态口令步骤
    if (r && r.mfa_required) {
      step.value = 'mfa';
      mfaToken.value = r.mfa_token || '';
      mfaCode.value = '';
      error.value = '';
      return;
    }
    // 管理员强制双因子但还没绑定：引导去个人中心
    if (r && r.mfa_setup_required) {
      error.value = '管理员要求启用双因子认证，请先在个人中心完成绑定';
      return;
    }
    await afterLogin();
  } catch (e) {
    error.value = e.message || '登录失败';
    // 验证码只在后端明确要求（captcha_required）时取码展示；
    // 普通失败预取会让输入框在第 1 次失败就出现，和 captcha_after_failures 阈值语义不符。
  } finally {
    loading.value = false;
  }
}

async function submitMfa() {
  if (!mfaCode.value) { error.value = '请输入动态验证码'; return; }
  loading.value = true;
  try {
    await auth.completeMfaSignin(mfaToken.value, mfaCode.value.trim(), remember.value);
    await afterLogin();
  } catch (e) {
    error.value = e.message || '动态验证码不正确';
  } finally {
    loading.value = false;
  }
}

/** 登录成功后的收尾：初始密码强制改密 → 钉钉自动绑定 → 跳转。 */
async function afterLogin() {
  if (auth.mustChange) {
    router.replace('/settings/profile');
    return;
  }
  const bindResult = await dt.bindAfterSignin();
  if (bindResult && bindResult.bound) ElMessage.success('钉钉绑定成功，下次可直接扫码登录');
  else if (bindResult && bindResult.error) ElMessage.warning('钉钉绑定未完成：' + bindResult.error + '。可重新扫码登录后重试');
  router.replace(redirectTarget());
}

</script>

<style scoped>
.login-page {
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
  background: radial-gradient(900px 480px at 12% 8%, var(--c-brand-soft), transparent 65%),
              linear-gradient(rgba(255, 80, 0, 0.035) 1px, transparent 1px),
              linear-gradient(90deg, rgba(255, 80, 0, 0.035) 1px, transparent 1px),
              linear-gradient(135deg, #fff7f2 0%, var(--el-bg-color-page) 55%, #f5f7fa 100%);
  background-size: auto, 40px 40px, 40px 40px, auto;
}
.login-stage {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--sp-32) var(--sp-24);
}
.login-card {
  width: min(960px, 100%);
  display: grid;
  grid-template-columns: 1.05fr 1fr;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--r-modal);
  overflow: hidden;
  box-shadow: 0 24px 64px rgba(31, 35, 45, 0.1), 0 2px 8px rgba(31, 35, 45, 0.04);
}
.login-brand {
  position: relative;
  overflow: hidden;
  padding: var(--sp-48) var(--sp-40);
  color: #fff;
  background: radial-gradient(circle at 82% 14%, rgba(255, 255, 255, 0.2), transparent 45%),
              linear-gradient(155deg, #FF7A33 0%, var(--c-brand) 55%, #D93E00 100%);
}
/* 底纹：任务编排流程、业务数据看板、机器人接入与数据汇聚的线稿，呼应工作台三大能力 */
.login-brand::before {
  content: '';
  position: absolute;
  inset: 0;
  background: url('/login-pattern.svg') center / 480px 480px repeat;
  opacity: 0.45;
  pointer-events: none;
}
.login-brand::after {
  content: '';
  position: absolute;
  width: 280px;
  height: 280px;
  right: -90px;
  bottom: -90px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 50%;
  pointer-events: none;
}
.lb-inner { position: relative; z-index: 1; display: flex; flex-direction: column; height: 100%; }
.lb-head { display: flex; align-items: center; gap: var(--sp-16); }
.lb-logo { width: 56px; height: 56px; flex: none; border-radius: 14px; box-shadow: 0 8px 20px rgba(120, 30, 0, 0.22); }
.lb-title { margin: 0 0 var(--sp-4); font-size: 22px; font-weight: var(--fw-bold); }
.lb-tag { margin: 0; font-size: 13px; opacity: 0.9; }
.lb-feats {
  list-style: none;
  margin: auto 0 var(--sp-32);
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--sp-12);
}
.lb-feats li {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  padding: var(--sp-10) var(--sp-12);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.12);
  font-size: var(--el-font-size-base);
}
.lb-foot { margin: 0; font-size: 12px; opacity: 0.85; display: flex; align-items: center; gap: var(--sp-6); }

.login-form {
  padding: var(--sp-48) var(--sp-40);
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.lf-title { margin: 0 0 var(--sp-28); font-size: 24px; font-weight: var(--fw-bold); }
.lf-alert { margin-bottom: var(--sp-16); }
.lf-actions { display: flex; flex-direction: column; gap: var(--sp-12); margin-top: var(--sp-12); }
.lf-actions .lf-btn { margin-left: 0; } /* 覆盖 Element Plus 的 .el-button + .el-button { margin-left: 12px } */
.lf-btn { width: 100%; }
/* 钉钉按钮作为次级操作：去掉默认描边带来的视觉错位感，与上方主按钮保持一致的盒模型 */
.lf-btn--ding {
  color: var(--c-brand-dark);
  border-color: var(--el-color-primary-light-7);
  background: var(--c-brand-soft);
}
.lf-btn--ding:hover { border-color: var(--el-color-primary-light-5); background: var(--el-color-primary-light-8); }
.lf-remember { margin: 0 0 var(--sp-4); }
.lf-captcha { display: flex; align-items: center; gap: var(--sp-8); width: 100%; }
.lf-captcha-img {
  width: 120px; height: 40px; flex: none; cursor: pointer;
  border: 1px solid var(--el-border-color); border-radius: var(--el-border-radius-base);
  background: #f7f8fa;
}
.lf-captcha-input { flex: 1; }
.lf-hint { margin: var(--sp-20) 0 0; font-size: 12px; line-height: 1.6; color: var(--el-text-color-secondary); text-align: center; }

.login-footer {
  flex: none;
  min-height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: var(--sp-8);
  padding: var(--sp-8) var(--sp-16);
  font-size: var(--el-font-size-extra-small);
  color: var(--el-text-color-secondary);
  background: var(--el-bg-color);
  border-top: 1px solid var(--el-border-color);
}
.login-footer-sep { opacity: 0.5; }

@media (max-width: 860px) {
  .login-card { grid-template-columns: 1fr; width: min(440px, 100%); }
  .login-brand { display: none; }
  .login-form { padding: var(--sp-32) var(--sp-24); }
}
@media (max-width: 480px) {
  .login-stage { padding: var(--sp-16); }
  .login-form { padding: var(--sp-24) var(--sp-16); }
  .login-footer { font-size: 11px; gap: var(--sp-6); }
}
</style>
