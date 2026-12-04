<template>
  <div class="qw">
    <el-card shadow="never">
      <template #header>
        <h1 class="v-title">和风天气凭证</h1>
      </template>

      <el-alert
        v-if="masked.configured"
        type="success"
        :closable="false"
        show-icon
        class="qw-hint"
      >
        已配置（{{ sourceLabel }}） · 天气 Key {{ masked.key_hint || '—' }} · 城市搜索 Key {{ masked.geo_key_hint || '复用天气 Key' }}
        <br>天气 API {{ masked.api_base }} · 城市搜索 {{ masked.geo_base }}
        <span v-if="masked.updated_at"> · 更新于 {{ fmtTime(masked.updated_at) }}</span>
      </el-alert>
      <el-alert v-else type="warning" :closable="false" show-icon class="qw-hint">
        尚未配置和风天气 Key，天气预报页面无法取数。请在下方填写并保存（也可继续在 .env 中配置 QWEATHER_KEY）。
      </el-alert>

      <el-form label-width="160px" class="qw-form">
        <el-form-item label="天气 API Key">
          <el-input
            v-model="form.key"
            type="password"
            show-password
            clearable
            :placeholder="masked.configured ? '已设置，修改请重填；留空保持不变' : '请输入和风天气 Key'"
          />
        </el-form-item>
        <el-form-item label="天气 API 基址">
          <el-input v-model="form.api_base" placeholder="https://devapi.qweather.com" />
        </el-form-item>
        <el-form-item label="城市搜索 Key">
          <el-input
            v-model="form.geo_key"
            type="password"
            show-password
            clearable
            placeholder="仅当城市搜索服务与天气服务 Key 不同时填写（如高德 Web 服务 Key / 百度 AK）；留空复用天气 Key"
          />
          <div class="qw-help">
            当前：{{ masked.geo_key_hint ? masked.geo_key_hint + '（独立 Key）' : '复用天气 Key' }}
            <el-button
              v-if="masked.geo_key_hint"
              v-perm="'admin:qweather'"
              link
              type="primary"
              @click="clearGeoKey"
            >清除独立 Key</el-button>
          </div>
        </el-form-item>
        <el-form-item label="城市搜索接口">
          <el-input v-model="form.geo_base" placeholder="https://geoapi.qweather.com（或完整 URL，支持 {city}/{key} 占位符）" />
          <div class="qw-help">
            内置支持：和风 GeoAPI 基址、Open-Meteo 城市搜索完整 URL、高德 / 百度地理编码；其他服务请写完整 URL 并用
            <code>{city}</code> / <code>{key}</code> 占位符。用高德 / 百度时请在上方的「城市搜索 Key」填对应服务的 Web 服务 Key / AK（不能用和风 Key）。
            解析结果只需返回城市 ID 或经纬度。
          </div>
        </el-form-item>
        <el-form-item>
          <el-button v-perm="'admin:qweather'" type="primary" :loading="saving" @click="save">保存配置</el-button>
          <el-button
            v-perm="'admin:qweather'"
            :loading="verifying"
            :disabled="!masked.configured"
            @click="runVerify"
          >验证连接</el-button>
        </el-form-item>
      </el-form>

      <div v-if="result.state" class="qw-verify" :class="'is-' + result.state">
        <div class="qw-verify-h">
          {{ result.state === 'running' ? '正在验证…' : result.ok ? '验证通过' : '验证失败' }}
        </div>
        <div v-if="result.state !== 'running'" class="qw-verify-body">
          <span>天气 Key {{ result.key_hint || '—' }}</span>
          <span>城市搜索 Key {{ result.geo_key_hint || '复用天气 Key' }}</span>
          <span v-if="result.city">城市 {{ result.city }}</span>
          <span v-if="result.code">返回码 {{ result.code }}</span>
          <span>耗时 {{ result.elapsed_ms }} ms</span>
          <span v-if="result.error" class="qw-err">{{ result.error }}</span>
        </div>
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { fetchQweatherConfig, saveQweatherConfig, testQweatherConfig } from '@shared/api/dashboards.js';

const masked = ref({ configured: false, source: 'none', key_hint: '', geo_key_hint: '', api_base: '', geo_base: '' });
const form = reactive({ key: '', geo_key: '', api_base: '', geo_base: '' });
const saving = ref(false);
const verifying = ref(false);
const result = reactive({ state: '', ok: false, error: '', code: '', city: '', elapsed_ms: 0, key_hint: '', geo_key_hint: '' });

const sourceLabel = computed(() => ({
  file: '页面配置',
  env: '环境变量',
  none: '未配置',
}[masked.value.source] || masked.value.source || '未配置'));

function fmtTime(v) {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

async function load() {
  try {
    const res = await fetchQweatherConfig();
    masked.value = res || { configured: false, source: 'none' };
    form.key = '';
    form.geo_key = '';
    form.api_base = (res && res.api_base) || '';
    form.geo_base = (res && res.geo_base) || '';
  } catch (e) {
    ElMessage.error(e.message || '加载和风天气配置失败');
  }
}

async function save() {
  if (!form.key && !masked.value.configured) {
    ElMessage.error('请填写和风天气 API Key');
    return;
  }
  saving.value = true;
  try {
    const res = await saveQweatherConfig({
      key: form.key,
      geo_key: form.geo_key,
      api_base: form.api_base,
      geo_base: form.geo_base,
    });
    if (!res || !res.ok) {
      ElMessage.error((res && res.error) || '保存失败');
      return;
    }
    masked.value = res;
    form.key = '';
    form.geo_key = '';
    ElMessage.success('和风天气凭证已保存，天气预报已即时生效');
    await runVerify();
  } catch (e) {
    ElMessage.error(e.message || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function clearGeoKey() {
  saving.value = true;
  try {
    const res = await saveQweatherConfig({
      key: form.key,
      clear_geo_key: true,
      api_base: form.api_base,
      geo_base: form.geo_base,
    });
    if (!res || !res.ok) {
      ElMessage.error((res && res.error) || '清除失败');
      return;
    }
    masked.value = res;
    form.key = '';
    form.geo_key = '';
    ElMessage.success('已清除独立城市搜索 Key，恢复复用天气 Key');
    await runVerify();
  } catch (e) {
    ElMessage.error(e.message || '清除失败');
  } finally {
    saving.value = false;
  }
}

async function runVerify() {
  verifying.value = true;
  result.state = 'running';
  result.ok = false;
  result.error = '';
  try {
    const res = await testQweatherConfig();
    result.ok = !!(res && res.ok);
    result.state = result.ok ? 'ok' : 'fail';
    result.key_hint = (res && res.key_hint) || '';
    result.geo_key_hint = (res && res.geo_key_hint) || '';
    result.city = (res && res.city) || '';
    result.code = (res && res.code) || '';
    result.elapsed_ms = (res && res.elapsed_ms) || 0;
    result.error = (res && res.error) || '';
  } catch (e) {
    result.state = 'fail';
    result.error = e.message || '验证失败';
  } finally {
    verifying.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.qw { padding: var(--sp-20); }
.qw-hint { margin-bottom: var(--sp-20); }
.qw-form { max-width: 720px; }
.qw-help { margin-top: 4px; font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); line-height: 1.6; }
.qw-help code { padding: 0 4px; background: var(--el-fill-color-light); border-radius: 3px; }
.qw-verify {
  margin-top: var(--sp-12); max-width: 720px; padding: var(--sp-12) var(--sp-16);
  border: 1px solid var(--el-border-color-lighter); border-radius: 8px;
}
.qw-verify.is-ok { border-color: var(--el-color-success-light-5); background: var(--el-color-success-light-9); }
.qw-verify.is-fail { border-color: var(--el-color-danger-light-5); background: var(--el-color-danger-light-9); }
.qw-verify-h { font-weight: 600; margin-bottom: 4px; }
.qw-verify-body { display: flex; flex-wrap: wrap; gap: var(--sp-16); font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); }
.qw-err { color: var(--el-color-danger); }
</style>
