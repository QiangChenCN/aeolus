<template>
  <div>
    <div class="pi-sec-row">
      <div class="pi-sec-info">
        <div class="pi-sec-h">双因子认证（TOTP）</div>
        <div class="pi-sec-d">
          <template v-if="status.enabled">
            已启用：登录时除密码外还需验证器 App 的动态码
            <template v-if="status.recoveryLeft">（剩余 {{ status.recoveryLeft }} 个恢复码）</template>
          </template>
          <template v-else-if="status.required">
            管理员要求启用双因子认证，请立即完成绑定
          </template>
          <template v-else>绑定验证器 App 后，登录除密码外还需输入 6 位动态码</template>
        </div>
      </div>
      <template v-if="status.enabled">
        <el-button size="small" type="primary" plain @click="openDlg('codes')">恢复码</el-button>
        <el-button size="small" type="danger" plain @click="openDlg('disable')">关闭</el-button>
      </template>
      <el-button v-else size="small" type="primary" plain :loading="loading" @click="openDlg('setup')">启用</el-button>
    </div>

    <el-dialog v-model="dlg" :title="dlgTitle" width="460px" align-center destroy-on-close>
      <!-- 绑定：扫码 + 手输密钥 + 校验动态码 -->
      <template v-if="mode === 'setup'">
        <p class="mfa-tip">用验证器 App（阿里云 / Google Authenticator / 1Password）扫描二维码，或手动输入密钥：</p>
        <img v-if="qrDataUrl" class="mfa-qr" :src="qrDataUrl" alt="TOTP 二维码" />
        <el-input v-model="secret" class="mfa-secret" readonly>
          <template #prepend>密钥</template>
        </el-input>
        <el-form label-position="top" class="mfa-form">
          <el-form-item label="App 上显示的 6 位动态码">
            <el-input v-model="code" maxlength="6" placeholder="请输入动态码" @keyup.enter="confirmSetup" />
          </el-form-item>
        </el-form>
      </template>

      <!-- 恢复码：生成或重新生成 -->
      <template v-else-if="mode === 'codes'">
        <template v-if="recoveryCodes.length">
          <el-alert
            type="warning"
            :closable="false"
            show-icon
            title="请立即保存恢复码"
            description="每个恢复码只能使用一次；关闭本窗口后不再显示明文。"
          />
          <ul class="mfa-codes">
            <li v-for="c in recoveryCodes" :key="c">{{ c }}</li>
          </ul>
        </template>
        <template v-else>
          <p class="mfa-tip">重新生成恢复码会让旧恢复码立即作废，请确认输入当前动态码：</p>
          <el-form label-position="top" class="mfa-form">
            <el-form-item label="App 上显示的 6 位动态码">
              <el-input v-model="code" maxlength="6" placeholder="请输入动态码" @keyup.enter="regenCodes" />
            </el-form-item>
          </el-form>
        </template>
      </template>

      <!-- 关闭双因子 -->
      <template v-else-if="mode === 'disable'">
        <p class="mfa-tip">关闭后仅凭密码即可登录。请输入当前动态码（或一次性恢复码）确认本人操作：</p>
        <el-form label-position="top" class="mfa-form">
          <el-form-item label="动态码 / 恢复码">
            <el-input v-model="code" maxlength="20" placeholder="请输入动态码或恢复码" @keyup.enter="confirmDisable" />
          </el-form-item>
        </el-form>
      </template>

      <template #footer>
        <el-button size="small" @click="closeDlg">关闭</el-button>
        <el-button
          v-if="mode === 'setup'"
          size="small"
          type="primary"
          :loading="loading"
          @click="confirmSetup"
        >确认启用</el-button>
        <el-button
          v-else-if="mode === 'codes' && !recoveryCodes.length"
          size="small"
          type="primary"
          :loading="loading"
          @click="regenCodes"
        >重新生成</el-button>
        <el-button
          v-else-if="mode === 'disable'"
          size="small"
          type="danger"
          :loading="loading"
          @click="confirmDisable"
        >关闭双因子</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import QRCode from 'qrcode';
import {
  disableMfa,
  enableMfa,
  fetchMfaStatus,
  regenerateMfaRecoveryCodes,
  setupMfa,
} from '@shared/api/auth.js';

/**
 * 个人中心的双因子认证（TOTP）绑定卡片。
 *
 * 流程：setup 拿密钥 → 验证器 App 扫码/手输 → 输入动态码确认 → 启用并一次性展示恢复码。
 * 关闭与重置恢复码都需要动态码（或恢复码）确认，避免被他人解锁。
 */
const emit = defineEmits(['changed']);

const status = ref({ enabled: false, required: false, recoveryLeft: 0 });
const dlg = ref(false);
const mode = ref('setup');
const loading = ref(false);
const qrDataUrl = ref('');
const secret = ref('');
const code = ref('');
const recoveryCodes = ref([]);

const dlgTitle = computed(() => {
  if (mode.value === 'setup') return '启用双因子认证';
  if (mode.value === 'codes') return '一次性恢复码';
  return '关闭双因子认证';
});

async function loadStatus() {
  try {
    const r = await fetchMfaStatus();
    status.value = {
      enabled: !!r.enabled,
      required: !!r.required,
      recoveryLeft: r.recoveryLeft || 0,
    };
  } catch (e) { /* 状态读取失败不阻断页面 */ }
}

async function openDlg(m) {
  mode.value = m;
  code.value = '';
  recoveryCodes.value = [];
  qrDataUrl.value = '';
  secret.value = '';
  dlg.value = true;
  if (m === 'setup') {
    loading.value = true;
    try {
      const r = await setupMfa();
      secret.value = r.secret || '';
      if (r.uri) qrDataUrl.value = await QRCode.toDataURL(r.uri, { width: 200, margin: 1 });
    } catch (e) {
      ElMessage.error(e.message || '生成密钥失败');
      dlg.value = false;
    } finally {
      loading.value = false;
    }
  }
}

function closeDlg() {
  dlg.value = false;
  code.value = '';
  recoveryCodes.value = [];
}

async function confirmSetup() {
  if (!code.value) { ElMessage.warning('请输入动态码'); return; }
  loading.value = true;
  try {
    const r = await enableMfa(code.value.trim());
    recoveryCodes.value = r.recovery_codes || [];
    code.value = '';
    // 启用成功后切到「恢复码」视图：一次性展示明文，提醒用户保存
    mode.value = 'codes';
    await loadStatus();
    emit('changed');
    ElMessage.success('双因子认证已启用');
  } catch (e) {
    ElMessage.error(e.message || '启用失败');
  } finally {
    loading.value = false;
  }
}

async function regenCodes() {
  if (!code.value) { ElMessage.warning('请输入动态码'); return; }
  loading.value = true;
  try {
    const r = await regenerateMfaRecoveryCodes(code.value.trim());
    recoveryCodes.value = r.recovery_codes || [];
    code.value = '';
    await loadStatus();
    ElMessage.success('恢复码已重新生成');
  } catch (e) {
    ElMessage.error(e.message || '生成失败');
  } finally {
    loading.value = false;
  }
}

async function confirmDisable() {
  if (!code.value) { ElMessage.warning('请输入动态码或恢复码'); return; }
  loading.value = true;
  try {
    await disableMfa(code.value.trim());
    await loadStatus();
    closeDlg();
    emit('changed');
    ElMessage.success('已关闭双因子认证');
  } catch (e) {
    ElMessage.error(e.message || '关闭失败');
  } finally {
    loading.value = false;
  }
}

loadStatus();

defineExpose({ loadStatus });
</script>

<style scoped>
.mfa-tip { margin: 0 0 var(--sp-12); color: var(--el-text-color-secondary); font-size: var(--el-font-size-small); line-height: var(--lh-relaxed); }
.mfa-qr { display: block; margin: 0 auto var(--sp-12); width: 180px; height: 180px; }
.mfa-secret { margin-bottom: var(--sp-12); }
.mfa-form { margin-top: var(--sp-8); }
.mfa-codes {
  margin: var(--sp-12) 0 0; padding: var(--sp-12); list-style: none;
  background: var(--el-fill-color-light); border-radius: var(--el-border-radius-base);
  font-family: var(--el-font-family-monospace, monospace); font-size: var(--el-font-size-medium);
  display: grid; grid-template-columns: repeat(2, 1fr); gap: var(--sp-8);
}
</style>
