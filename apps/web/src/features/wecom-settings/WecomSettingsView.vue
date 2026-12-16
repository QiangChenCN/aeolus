<template>
  <div class="wc">
    <p class="muted">
      基于官方 <code>@wecom/cli</code>。CLI 的服务目录与参数 schema 在线下发，本页只做通用命令代理，
      不写死业务方法；机器人凭证由 CLI 加密保存在自己的配置目录，本项目不接触明文。
    </p>

    <el-card class="blk" shadow="never">
      <template #header>
        <span class="blk-h">授权状态</span>
        <el-button v-perm="'admin:bot'" link type="primary" size="small" :loading="refreshing" @click="refresh">刷新</el-button>
      </template>

      <div v-if="cfgLoaded && !cfg.binFound" class="install-box">
        <div>
          <strong>未检测到 wecom-cli</strong>
          <div class="tip">授权、版本检查与功能测试台都依赖官方 CLI。点击安装将执行 npm install -g @wecom/cli。</div>
        </div>
        <el-button
          v-perm="'admin:bot'" type="primary" size="small"
          :loading="upgrade.running && upgrade.kind === 'install'" @click="doInstall"
        >安装 CLI</el-button>
      </div>

      <div class="wc-state">
        <span class="dot" :class="status.authorized ? 'ok' : 'off'" />
        <span class="state-text">{{ stateText }}</span>
      </div>

      <div class="wc-version">
        <span>CLI 版本：{{ version || '未知' }}</span>
        <el-button v-perm="'admin:bot'" link type="primary" size="small" :loading="checking" @click="checkVersion">检查更新</el-button>
      </div>
      <el-alert v-if="updateError" type="error" :closable="false" show-icon class="wc-alert">{{ updateError }}</el-alert>
      <div v-if="updateInfo.latest" class="wc-update">
        <span>最新版本：{{ updateInfo.latest }}</span>
        <el-tag v-if="!updateInfo.needsUpdate" type="success" size="small">已是最新</el-tag>
        <el-button
          v-if="updateInfo.needsUpdate && !upgrade.running"
          v-perm="'admin:bot'" type="warning" size="small" @click="doUpgrade"
        >更新</el-button>
      </div>
      <div v-if="upgrade.running || upgrade.phase === 'done' || upgrade.phase === 'error'" class="upgrade-box">
        <el-progress
          :percentage="upgrade.percent >= 0 ? upgrade.percent : 0"
          :status="upgrade.phase === 'error' ? 'exception' : (upgrade.phase === 'done' ? 'success' : '')"
        />
        <div class="tip">{{ upgrade.detail }}</div>
        <pre v-if="upgrade.error" class="console">{{ upgrade.error }}</pre>
      </div>

      <el-alert v-if="status.error" type="error" :closable="false" show-icon class="wc-alert">
        {{ status.error }}
        <div v-if="status.detail" class="detail">命令：{{ status.detail.command }}｜退出码：{{ status.detail.exitCode }}｜stderr：{{ status.detail.stderr || '（空）' }}</div>
      </el-alert>

      <div class="wc-actions">
        <el-button
          v-if="!status.authorized"
          v-perm="'admin:bot'" type="primary" :loading="authRunning" :disabled="authRunning" @click="startAuth"
        >扫码授权</el-button>
        <el-button v-if="authRunning" v-perm="'admin:bot'" @click="cancelAuth">取消授权</el-button>
        <span v-if="status.authorized" class="ok-tip">已授权，无需扫码</span>
        <span v-else class="tip">扫码等待上限 5 分钟；失败时下方会显示 CLI 原始日志</span>
      </div>

      <div v-if="qrDataUrl" class="qr-wrap">
        <img :src="qrDataUrl" alt="企业微信授权二维码" class="qr" />
        <div class="tip">请用企业微信扫码并完成绑定</div>
      </div>
      <el-alert v-if="authError" type="error" :closable="false" show-icon class="wc-alert">{{ authError }}</el-alert>
      <pre v-if="authLogText" class="console">{{ authLogText }}</pre>
    </el-card>

    <el-card class="blk" shadow="never">
      <template #header>
        <span class="blk-h">高级配置</span>
        <span class="tip">一般无需修改，自动探测失败时再展开</span>
      </template>
      <el-alert v-if="configWarning" type="warning" :closable="false" show-icon class="wc-alert">
        {{ configWarning }}。请展开下方填写 CLI / npm 的绝对路径，或在服务端设置 WECOM_CLI_BIN / WECOM_NPM_BIN。
      </el-alert>
      <el-collapse v-model="advancedOpen">
        <el-collapse-item name="advanced">
          <template #title>CLI 路径 / 超时 / npm 路径</template>
          <el-form :model="form" label-width="130px">
            <el-form-item label="CLI 可执行文件">
              <el-input v-model="form.binPath" placeholder="留空从 PATH 查找 wecom-cli（推荐 npm install -g @wecom/cli）" />
            </el-form-item>
            <el-form-item label="CLI 配置目录">
              <el-input :model-value="cfg.configDir" disabled />
              <div class="tip">由系统统一管理（避开 CLI 沙箱保护路径），页面不可修改</div>
            </el-form-item>
            <el-form-item label="命令超时（秒）">
              <el-input-number v-model="form.timeoutSec" :min="5" :max="900" />
            </el-form-item>
            <el-form-item label="npm 可执行文件">
              <el-input v-model="form.npmBin" placeholder="留空从 PATH 查找 npm；服务器可用 WECOM_NPM_BIN 配置" />
            </el-form-item>
          </el-form>
          <div class="wc-actions">
            <el-button v-perm="'admin:bot'" type="primary" :loading="saving" @click="save">保存</el-button>
            <span class="tip">
              当前生效：{{ cfg.binPath || 'PATH 查找' }}（{{ cfg.binFound ? '已找到' : '未找到' }}）｜{{ cfg.npmBin || 'npm' }}｜{{ cfg.timeoutSec }}s
            </span>
          </div>
        </el-collapse-item>
      </el-collapse>
    </el-card>

    <el-card class="blk" shadow="never">
      <template #header><span class="blk-h">功能测试台</span></template>
      <WecomApiTester />
    </el-card>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  wecomConfig, saveWecomConfig, wecomStatus, wecomVersion,
  wecomAuthInit, wecomAuthCancel, wecomQrcode, wecomAuthLog,
  wecomUpdateCheck, wecomUpdateStatus, wecomUpdateStart, wecomInstall,
} from '@shared/api/wecom.js';
import WecomApiTester from './WecomApiTester.vue';

const status = ref({ ok: false, authorized: false, raw: '', error: '' });
const version = ref('');
const cfg = ref({ binPath: '', configDir: '', timeoutSec: 60, binFound: false, npmBin: '' });
const refreshing = ref(false);
const saving = ref(false);
const cfgLoaded = ref(false);
const advancedOpen = ref([]);
const form = reactive({ binPath: '', timeoutSec: 60, npmBin: '' });

const authRunning = ref(false);
const authError = ref('');
const authLogText = ref('');
const qrDataUrl = ref('');
let pollTimer = null;
let authStartedAt = 0;

const checking = ref(false);
const updateInfo = reactive({ current: '', latest: '', needsUpdate: false });
const updateError = ref('');
const upgrade = reactive({ kind: 'upgrade', running: false, phase: 'idle', detail: '', percent: 0, error: null });
let upgradeTimer = null;

const stateText = computed(() => {
  if (status.value.ok) return status.value.authorized ? '已授权' : '未授权';
  return '检测失败';
});

const configWarning = computed(() => {
  if (!cfgLoaded.value) return '';
  if (!cfg.value.binFound) return '未找到 wecom-cli 可执行文件';
  const e = status.value.error || '';
  return e.includes('找不到可执行文件') ? e : '';
});

function fail(res, fallback) {
  ElMessage.error((res && res.error) || fallback);
}

async function checkVersion() {
  checking.value = true;
  updateError.value = '';
  try {
    const r = await wecomUpdateCheck();
    if (!r || r.ok === false) throw new Error((r && r.error) || '检查失败');
    Object.assign(updateInfo, {
      current: r.current || '',
      latest: r.latest || '',
      needsUpdate: !!r.needsUpdate,
    });
    if (r.current) version.value = r.current;
    // 用户主动检查时清掉上一次升级的历史结果，避免旧错误条一直挂着
    if (!upgrade.running) {
      Object.assign(upgrade, { phase: 'idle', detail: '', percent: 0, error: null });
    }
  } catch (e) {
    updateError.value = e.message || '检查失败';
  } finally {
    checking.value = false;
  }
}

function applyUpgrade(d) {
  upgrade.kind = d?.kind || 'upgrade';
  upgrade.running = !!d?.running;
  upgrade.phase = d?.phase || 'idle';
  upgrade.detail = d?.detail || '';
  upgrade.percent = typeof d?.percent === 'number' ? d.percent : 0;
  upgrade.error = d?.error || null;
}

function stopUpgradePoll() {
  if (upgradeTimer) clearInterval(upgradeTimer);
  upgradeTimer = null;
}

async function pollUpgrade() {
  try {
    const r = await wecomUpdateStatus();
    const d = (r && r.data) || r || {};
    const wasRunning = upgrade.running;
    applyUpgrade(d);
    if (!d.running && wasRunning) {
      stopUpgradePoll();
      await refresh();
      await loadConfig();
      await checkVersion();
      const isInstall = d.kind === 'install';
      if (d.phase === 'done') ElMessage.success(isInstall ? 'CLI 安装完成' : '企业微信 CLI 更新完成');
      else ElMessage.error(d.error || (isInstall ? '安装失败' : '更新失败'));
    }
  } catch (e) {
    upgrade.error = e.message || '轮询升级状态失败';
  }
}

async function doInstall() {
  if (upgrade.running) return;
  const ok = await ElMessageBox.confirm(
    '将在服务端执行 npm install -g @wecom/cli（全局安装）。安装后若仍提示找不到，请重启后端或在高级配置里填写 CLI 绝对路径。',
    '安装企业微信 CLI',
    { type: 'warning', confirmButtonText: '安装', cancelButtonText: '取消' },
  ).then(() => true).catch(() => false);
  if (!ok) return;
  try {
    const r = await wecomInstall();
    if (r && r.ok === false) throw new Error(r.error || '启动安装失败');
    applyUpgrade(r || {});
    stopUpgradePoll();
    upgradeTimer = setInterval(pollUpgrade, 1000);
  } catch (e) {
    fail(e, '启动安装失败');
  }
}

async function doUpgrade() {
  if (upgrade.running || checking.value) return;
  const ok = await ElMessageBox.confirm(
    `当前 ${version || updateInfo.current || '未知'}，最新 ${updateInfo.latest}。更新会替换全局 @wecom/cli，期间请勿执行 CLI 命令。`,
    '更新企业微信 CLI',
    { type: 'warning', confirmButtonText: '更新', cancelButtonText: '取消' },
  ).then(() => true).catch(() => false);
  if (!ok) return;
  try {
    const r = await wecomUpdateStart();
    if (!r || r.ok === false) throw new Error((r && r.error) || '启动更新失败');
    applyUpgrade(r);
    stopUpgradePoll();
    upgradeTimer = setInterval(pollUpgrade, 1000);
  } catch (e) {
    fail(e, '启动更新失败');
  }
}

async function refresh() {
  refreshing.value = true;
  try {
    const [s, v] = await Promise.all([wecomStatus(), wecomVersion()]);
    status.value = s || {};
    if (v && v.ok) version.value = v.version || '';
  } catch (e) {
    status.value = { ok: false, error: e.message || '检测失败' };
  } finally {
    refreshing.value = false;
  }
}

async function loadConfig() {
  try {
    const r = await wecomConfig();
    if (!r || !r.ok) return fail(r, '配置加载失败');
    cfg.value = r;
    // 表单只填用户显式配置过的绝对路径；默认值（wecom-cli / npm）留空表示走自动探测
    const isAbs = (p) => typeof p === 'string' && (p[0] === '/' || /^[A-Za-z]:/.test(p));
    Object.assign(form, {
      binPath: isAbs(r.binPath) ? r.binPath : '',
      timeoutSec: r.timeoutSec || 60,
      npmBin: isAbs(r.npmBin) ? r.npmBin : '',
    });
    cfgLoaded.value = true;
  } catch (e) {
    fail(e, '配置加载失败');
  }
}

async function save() {
  saving.value = true;
  try {
    const r = await saveWecomConfig({
      binPath: form.binPath,
      timeoutSec: form.timeoutSec,
      npmBin: form.npmBin,
    });
    if (!r || !r.ok) return fail(r, '保存失败');
    cfg.value = r;
    ElMessage.success('已保存，下次调用立即生效');
    await refresh();
  } catch (e) {
    fail(e, '保存失败');
  } finally {
    saving.value = false;
  }
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  authRunning.value = false;
}

async function pollAuth() {
  try {
    const [q, s, l] = await Promise.all([wecomQrcode(), wecomStatus(), wecomAuthLog()]);
    if (q && q.dataUrl) qrDataUrl.value = q.dataUrl;
    authLogText.value = (l && l.log) || '';
    if (s && s.ok && s.authorized) {
      stopPolling();
      qrDataUrl.value = '';
      ElMessage.success('授权成功');
      await refresh();
      return;
    }
    if (s && s.ok === false && s.error) {
      authError.value = s.error;
      stopPolling();
      return;
    }
    if (Date.now() - authStartedAt > 5 * 60 * 1000) {
      authError.value = '扫码等待已超过 5 分钟，请重新发起授权';
      stopPolling();
    }
  } catch (e) {
    authError.value = e.message || '轮询授权状态失败';
    stopPolling();
  }
}

async function startAuth() {
  if (status.value.authorized) {
    ElMessage.info('当前已授权，无需扫码');
    return;
  }
  authError.value = '';
  authLogText.value = '';
  qrDataUrl.value = '';
  try {
    const r = await wecomAuthInit();
    if (!r || !r.ok) return fail(r, '启动授权失败');
    authStartedAt = Date.now();
    authRunning.value = true;
    pollTimer = setInterval(pollAuth, 2000);
    await pollAuth();
  } catch (e) {
    fail(e, '启动授权失败');
  }
}

async function cancelAuth() {
  try {
    const r = await wecomAuthCancel();
    if (!r || !r.ok) return fail(r, '取消失败');
    stopPolling();
    qrDataUrl.value = '';
    ElMessage.success('已取消授权');
    await refresh();
  } catch (e) {
    fail(e, '取消失败');
  }
}

onMounted(() => {
  loadConfig();
  refresh();
  // 若上次升级进程仍在（例如页面刷新），续上进度轮询
  wecomUpdateStatus().then((r) => {
    const d = (r && r.data) || r || {};
    // 只续跑仍在进行的任务；已结束的 done/error 是上次操作的历史结果，
    // 新页面加载时恢复它会出现「当前更新失败」的误导（尤其版本已是最新时）。
    if (d.running) {
      applyUpgrade(d);
      upgradeTimer = setInterval(pollUpgrade, 1000);
    }
  }).catch(() => {});
});
onBeforeUnmount(() => {
  stopPolling();
  stopUpgradePoll();
});
</script>

<style scoped>
.wc { padding: var(--sp-20); max-width: 980px; }
.v-title { margin: 0 0 var(--sp-8); font-size: var(--el-font-size-extra-large); }
.muted { color: var(--el-text-color-secondary); margin: 0 0 var(--sp-16); font-size: 13px; line-height: 1.6; }
.blk { margin-bottom: var(--sp-16); }
.blk-h { font-weight: var(--fw-semibold); }
.wc-state { display: flex; align-items: center; gap: var(--sp-8); margin-bottom: var(--sp-12); }
.dot { width: 8px; height: 8px; border-radius: 50%; }
.dot.ok { background: #2e7d32; }
.dot.off { background: #9e9e9e; }
.state-text { font-weight: var(--fw-semibold); }
.ver { color: var(--el-text-color-secondary); font-size: 12px; }
.wc-version { display: flex; align-items: center; gap: var(--sp-8); font-size: 13px; margin-bottom: var(--sp-12); }
.wc-update { display: flex; align-items: center; gap: var(--sp-8); font-size: 13px; margin-top: var(--sp-8); }
.upgrade-box { margin-top: var(--sp-12); padding: var(--sp-12); background: #f5f7fa; border-radius: 4px; }
.wc-alert { margin-bottom: var(--sp-12); white-space: pre-wrap; }
.detail { font-size: 12px; margin-top: var(--sp-4); }
.wc-actions { display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap; }
.tip { color: var(--el-text-color-secondary); font-size: 12px; }
.install-box {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12);
  padding: 10px 12px; margin-bottom: var(--sp-12);
  background: #fff8e1; border: 1px solid #ffe082; border-radius: 4px;
}
.ok-tip { color: #2e7d32; font-size: 12px; }
.qr-wrap { margin-top: var(--sp-16); display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-8); }
.qr { width: 220px; height: 220px; border: 1px solid var(--el-border-color); }
.console {
  margin: var(--sp-12) 0 0; padding: var(--sp-12); max-height: 320px; overflow: auto;
  background: #f5f7fa; border-radius: 4px; font-size: 12px; line-height: 1.5; white-space: pre-wrap; word-break: break-all;
}
</style>
