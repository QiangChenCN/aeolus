<template>
  <el-dialog
    :model-value="open"
    :title="`${platformTip.app}扫码登录`"
    width="420px"
    :close-on-click-modal="false"
    @update:model-value="(v) => emit('update:open', v)"
    @closed="onClosed"
  >
    <div class="qr">
      <template v-if="state === 'success'">
        <div class="qr-success">
          <el-icon class="qr-success-icon"><CircleCheck /></el-icon>
          <p class="qr-tip">{{ tipText }}</p>
          <p v-if="platformTip.successNote" class="qr-note">{{ platformTip.successNote }}</p>
        </div>
      </template>
      <template v-else>
        <!-- 二维码过期：蒙层点击刷新（对齐 LangBot 的 expired overlay） -->
        <div v-if="state === 'expired' && qrImage" class="qr-frame qr-expired" @click="start">
          <img :src="qrImage" alt="扫码登录二维码" class="qr-img qr-img-expired" />
          <div class="qr-expired-mask"><el-icon><Refresh /></el-icon></div>
        </div>
        <div v-else class="qr-frame">
          <img v-if="qrImage" :src="qrImage" alt="扫码登录二维码" class="qr-img" />
          <div v-else class="qr-mask">{{ state === 'connecting' ? '正在获取二维码…' : '暂无二维码' }}</div>
        </div>

        <p class="qr-tip">{{ tipText }}</p>

        <p v-if="state !== 'success' && countdownText" class="qr-countdown">{{ countdownText }}</p>
      </template>

      <p v-if="platformTip.note && state !== 'success'" class="qr-note">{{ platformTip.note }}</p>

      <!-- 微信扫码后手机显示数字，需人工回填（LangBot 的 verify / verifying 两步） -->
      <div v-if="state === 'verify'" class="qr-verify">
        <el-input v-model="verifyCode" size="default" placeholder="请输入手机上显示的数字" maxlength="12" @keyup.enter="submitVerify" />
        <el-button size="default" type="primary" :disabled="!verifyCode.trim() || verifying" @click="submitVerify">提交</el-button>
      </div>
      <p v-if="state === 'verify' && verifyError" class="qr-err">{{ verifyError }}</p>

      <div v-if="state === 'verifying'" class="qr-verifying">
        <el-icon class="is-loading"><Loading /></el-icon>
        <span>正在验证…</span>
      </div>

      <p v-if="error" class="qr-err">{{ error }}</p>
    </div>

    <template #footer>
      <template v-if="state === 'success'">
        <el-button size="small" type="primary" @click="emit('update:open', false)">完成</el-button>
      </template>
      <template v-else>
        <el-button size="small" :loading="state === 'connecting'" @click="start">
          {{ state === 'expired' ? '刷新二维码' : '重新获取二维码' }}
        </el-button>
        <el-button size="small" @click="emit('update:open', false)">关闭</el-button>
      </template>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { CircleCheck, Loading, Refresh } from '@element-plus/icons-vue';
import QRCode from 'qrcode';
import { startBotQrLogin, fetchBotQrLoginStatus, cancelBotQrLogin } from '@shared/api/dashboards.js';
import { verifyBotQrLogin } from './bot-api.js';

/**
 * 扫码登录弹窗（对齐 LangBot 的 QrCodeLoginDialog）：
 * start 拉起二维码 → 本地渲染成图片 → 轮询 status → 成功后把凭据回抛给表单。
 * 微信扫码后手机会显示一串数字，需要用户回填（need_verify_code）。
 *
 * 六个已接入平台的文案各不相同；轮询节奏按 LangBot 固定 3000ms
 * （后端即使返回上游建议间隔也不采用，保持与参考一致）。
 */
const props = defineProps({
  open: { type: Boolean, default: false },
  /** 渠道清单里的 loginPlatform（weixin / feishu / dingtalk / wecombot / qqofficial / zalo） */
  platform: { type: String, default: 'weixin' },
});
const emit = defineEmits(['update:open', 'success']);

/** 轮询间隔固定 3000ms（对齐 LangBot 的 POLL_INTERVAL_MS）。 */
const POLL_INTERVAL_MS = 3000;

/** 各平台的扫码说明（文案对齐 LangBot 的平台配置）。 */
const PLATFORM_TIPS = {
  weixin: { scan: '请使用微信扫描二维码', app: '微信' },
  feishu: { scan: '请使用飞书扫描二维码', app: '飞书' },
  dingtalk: {
    scan: '请使用钉钉扫描二维码',
    app: '钉钉',
    note: '扫码会在钉钉侧一键创建 OpenClaw 机器人应用，钉钉随后会向扫码账号推送一段默认欢迎语；不想走一键创建可跳过扫码，直接在上方填写自建应用的 AppKey / AppSecret。',
    successNote: '机器人代码无法自动获取：群聊内发 AI 卡片时需要它，请前往钉钉开发者后台 > 应用 > 机器人配置中复制，并填入「机器人代码」；留空则回退使用 AppKey。',
  },
  wecombot: { scan: '请使用企业微信扫描二维码', app: '企业微信' },
  qqofficial: { scan: '请使用手机 QQ 扫描二维码', app: 'QQ' },
  zalo: { scan: '请使用 Zalo 扫描二维码', app: 'Zalo' },
};

const state = ref('idle'); // idle | connecting | waiting | scanned | verify | verifying | success | expired | error
const qrImage = ref('');
const sessionId = ref('');
const verifyCode = ref('');
/** 验证码错误提示（提交后再次回到 need_verify_code 时显示）。 */
const verifyError = ref('');
/** 正在提交验证码（LangBot 的 verifying 态）。 */
const verifying = ref(false);
const error = ref('');
/** 二维码剩余有效秒数，用于倒计时提示。 */
const remainSec = ref(0);
let timer = null;
let countdownTimer = null;
let successTimer = null;

const platformTip = computed(() => PLATFORM_TIPS[props.platform] || PLATFORM_TIPS.weixin);

const tipText = computed(() => ({
  connecting: '正在获取二维码…',
  waiting: `请使用${platformTip.value.app}扫描二维码`,
  scanned: '已扫码，请在手机上确认',
  verify: '请输入手机上显示的验证码',
  verifying: '正在验证…',
  success: '授权成功，凭据已回填',
  expired: '二维码已过期，点击刷新',
  error: '扫码失败，请重试',
}[state.value] || ''));

/** 倒计时格式对齐 LangBot：XmYYs（分）或 YYs（秒），前缀「二维码」。 */
const countdownText = computed(() => {
  if (!remainSec.value) return '';
  return `二维码 ${formatTime(remainSec.value)} 后失效`;
});

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}m${String(s).padStart(2, '0')}s` : `${s}s`;
}

watch(() => props.open, (v) => {
  if (v) start();
  else {
    stop();
    release();
  }
}, { immediate: true });

onBeforeUnmount(stop);

/** 拉起扫码会话并开始轮询。 */
async function start() {
  stop();
  stopCountdown();
  stopSuccessTimer();
  state.value = 'connecting';
  error.value = '';
  verifyError.value = '';
  verifying.value = false;
  qrImage.value = '';
  verifyCode.value = '';
  remainSec.value = 0;
  try {
    const r = await startBotQrLogin(props.platform);
    if (!r || r.ok === false) throw new Error(r?.error || '发起扫码失败');
    sessionId.value = r.sessionId;
    // 二维码尺寸与边距对齐 LangBot：width 224、margin 2。
    qrImage.value = await QRCode.toDataURL(r.qrUrl, { width: 224, margin: 2 });
    state.value = 'waiting';
    remainSec.value = Number(r.expiresIn) || 0;
    startCountdown();
    poll();
  } catch (e) {
    state.value = 'error';
    error.value = e.message || '发起扫码失败';
  }
}

/** 固定 3000ms 轮询状态（对齐 LangBot 的 POLL_INTERVAL_MS）。 */
function poll() {
  stop();
  timer = setInterval(async () => {
    if (!sessionId.value) return;
    try {
      const r = await fetchBotQrLoginStatus(sessionId.value);
      if (!r || r.ok === false) {
        error.value = r?.error || '查询扫码状态失败';
        return;
      }
      error.value = '';
      applyStatus(r);
    } catch (e) {
      error.value = e.message || '查询扫码状态失败';
    }
  }, POLL_INTERVAL_MS);
}

function stopSuccessTimer() {
  if (successTimer) {
    clearTimeout(successTimer);
    successTimer = null;
  }
}

/** 倒计时：二维码到期后提示重新获取。 */
function startCountdown() {
  stopCountdown();
  countdownTimer = setInterval(() => {
    if (remainSec.value > 0) remainSec.value -= 1;
    else stopCountdown();
  }, 1000);
}

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function applyStatus(r) {
  if (r.status === 'success') {
    stop();
    stopCountdown();
    state.value = 'success';
    // 对齐 LangBot：成功态展示 1.5s 后自动回调并关闭弹窗。
    stopSuccessTimer();
    successTimer = setTimeout(() => {
      emit('success', r.credentials || {});
      emit('update:open', false);
    }, 1500);
    return;
  }
  if (r.status === 'need_verify_code') {
    // 提交过验证码后再次要求输入 = 号码错误（LangBot 的 verify_code_retry）。
    if (verifying.value) {
      verifyError.value = '验证码错误，请重新输入';
      verifyCode.value = '';
    }
    verifying.value = false;
    state.value = 'verify';
    return;
  }
  if (r.status === 'verifying') {
    state.value = 'verifying';
    return;
  }
  if (r.status === 'expired') {
    stop();
    stopCountdown();
    state.value = 'expired';
    error.value = r.message || '二维码已过期，请重新获取';
    return;
  }
  if (r.status === 'error') {
    stop();
    stopCountdown();
    state.value = 'error';
    error.value = r.message || '扫码失败';
    return;
  }
  verifying.value = false;
  state.value = r.status === 'scanned' ? 'scanned' : 'waiting';
}

/**
 * 提交手机上的数字：走独立的 verify 端点（对齐 LangBot 的
 * POST /weixin/login/verify/<session_id>），只确认验证码并切到 verifying 态；
 * 真正的校验结果由下一次 status 轮询返回（验证码错误时回到 verify 并提示重试）。
 */
async function submitVerify() {
  const code = verifyCode.value.trim();
  if (!code || !sessionId.value || verifying.value) return;
  error.value = '';
  verifyError.value = '';
  verifying.value = true;
  state.value = 'verifying';
  try {
    const r = await verifyBotQrLogin(sessionId.value, code);
    if (!r || r.ok === false) {
      error.value = r?.error || '提交验证码失败';
      verifying.value = false;
      state.value = 'verify';
    }
    // verify 只确认验证码并切到 verifying；验证码是否正确由下一次 status 轮询判定。
  } catch (e) {
    error.value = e.message || '提交验证码失败';
    verifying.value = false;
    state.value = 'verify';
  }
}

function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  stopSuccessTimer();
}

/** 关闭时释放后端会话（凭据只在内存，不落库）。 */
async function release() {
  stopCountdown();
  const sid = sessionId.value;
  sessionId.value = '';
  if (!sid) return;
  try {
    await cancelBotQrLogin(sid);
  } catch {
    /* 会话过期即可忽略 */
  }
}

async function onClosed() {
  stop();
  stopCountdown();
  await release();
}
</script>

<style scoped>
.qr { display: flex; flex-direction: column; align-items: center; gap: var(--sp-12); }
.qr-frame {
  width: 224px; height: 224px; padding: 8px; box-sizing: content-box;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--el-border-color); border-radius: var(--r-md); background: #fff;
}
.qr-img { width: 224px; height: 224px; display: block; }
.qr-expired { position: relative; cursor: pointer; }
.qr-img-expired { opacity: 0.4; }
.qr-expired-mask {
  position: absolute; inset: 8px; display: flex; align-items: center; justify-content: center;
  background: rgba(255, 255, 255, 0.6); border-radius: var(--r-md); font-size: 32px;
  color: var(--el-text-color-secondary);
}
.qr-verifying { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 24px 0; color: var(--el-text-color-secondary); font-size: 13px; }
.qr-mask { color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); }
.qr-tip { margin: 0; color: var(--el-text-color-regular); font-size: var(--el-font-size-small); }
.qr-countdown { margin: 0; color: var(--el-text-color-secondary); font-size: var(--el-font-size-extra-small); }
.qr-note { margin: 0; color: var(--el-text-color-secondary); font-size: var(--el-font-size-extra-small); line-height: 1.5; }
.qr-success { display: flex; flex-direction: column; align-items: center; gap: var(--sp-8); padding: var(--sp-8) 0; }
.qr-success-icon { font-size: 32px; color: var(--el-color-success); }
.qr-verify { display: flex; gap: var(--sp-8); width: 100%; }
.qr-err { margin: 0; color: var(--el-color-danger); font-size: var(--el-font-size-extra-small); }
</style>
