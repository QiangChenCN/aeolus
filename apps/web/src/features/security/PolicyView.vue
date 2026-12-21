<template>
  <div class="adm">
    <h1 class="v-title">密码策略</h1>

    <p class="page-hint">以下策略仅作用于「新设置的密码」（新建账号、管理员重置、用户自助改密），不会对存量账号立即强制改密。</p>

    <el-form label-width="160px" class="adm-form">
      <div class="policy-section">
        <div class="section-title">密码强度</div>
        <el-form-item label="最小长度"><el-input-number v-model="policy.min_length" :min="6" :max="64" size="small" /></el-form-item>
        <el-form-item label="最大长度"><el-input-number v-model="policy.max_length" :min="6" :max="128" size="small" /></el-form-item>
        <el-form-item label="要求大写"><el-switch v-model="policy.require_upper" size="small" /></el-form-item>
        <el-form-item label="要求小写"><el-switch v-model="policy.require_lower" size="small" /></el-form-item>
        <el-form-item label="要求数字"><el-switch v-model="policy.require_digit" size="small" /></el-form-item>
        <el-form-item label="要求符号"><el-switch v-model="policy.require_symbol" size="small" /></el-form-item>
        <el-form-item label="泄露筛查">
          <el-switch v-model="policy.breach_check" size="small" />
          <span class="field-hint">命中常见弱口令词典时拒绝设置</span>
        </el-form-item>
        <el-form-item label="允许粘贴">
          <el-switch v-model="policy.allow_paste" size="small" />
          <span class="field-hint">关闭后密码输入框禁止粘贴</span>
        </el-form-item>
      </div>

      <el-divider />

      <div class="policy-section">
        <div class="section-title">历史与有效期</div>
        <el-form-item label="最大有效期(天)">
          <el-input-number v-model="policy.max_age_days" :min="0" :max="365" size="small" />
          <span class="field-hint">0 表示永不过期；到期后用户登录时强制改密</span>
        </el-form-item>
        <el-form-item label="防复用次数">
          <el-input-number v-model="policy.prevent_reuse" :min="0" :max="20" size="small" />
          <span class="field-hint">最近 N 次用过的密码不可重复设置，0 表示不限制</span>
        </el-form-item>
      </div>

      <el-divider />

      <div class="policy-section">
        <div class="section-title">登录保护</div>
        <el-form-item label="锁定尝试次数">
          <el-input-number v-model="policy.lockout_attempts" :min="1" :max="20" size="small" />
          <span class="field-hint">连续输错达到该次数后锁定账号</span>
        </el-form-item>
        <el-form-item label="锁定分钟">
          <el-input-number v-model="policy.lockout_minutes" :min="1" :max="1440" size="small" />
          <span class="field-hint">锁定时长，到期自动解锁</span>
        </el-form-item>
        <el-form-item label="验证码阈值">
          <el-input-number v-model="policy.captcha_after_failures" :min="0" :max="20" size="small" />
          <span class="field-hint">
            同一 IP+账号连续失败达到该次数后，登录需额外输入图形验证码；0 表示不启用
          </span>
        </el-form-item>
      </div>

      <el-form-item class="save-row">
        <el-button v-perm="'admin:policy'" type="primary" size="small" :loading="savingPolicy" @click="savePolicy">保存策略</el-button>
      </el-form-item>
    </el-form>
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { fetchPolicy, savePolicy as postPolicy } from '@shared/api/dashboards.js';

const policy = reactive({});
const savingPolicy = ref(false);

async function loadPolicy() {
  try { const r = await fetchPolicy(); Object.assign(policy, r.policy || {}); } catch (e) { ElMessage.error(e.message || '加载策略失败'); }
}
async function savePolicy() {
  savingPolicy.value = true;
  try { await postPolicy(policy); ElMessage.success('策略已保存'); }
  catch (e) { ElMessage.error(e.message || '保存失败'); }
  finally { savingPolicy.value = false; }
}
onMounted(loadPolicy);
</script>

<style scoped>
.adm { padding: var(--sp-20); }
.v-title { margin: 0 0 var(--sp-16); font-size: var(--el-font-size-extra-large); }
.page-hint { margin: 0 0 var(--sp-16); color: var(--el-text-color-secondary); line-height: var(--lh-relaxed); font-size: var(--el-font-size-small); }
.adm-form { max-width: 620px; }
.policy-section :deep(.el-form-item) { margin-bottom: var(--sp-16); }
.section-title { margin-bottom: var(--sp-12); font-weight: var(--fw-semibold); color: var(--el-text-color-primary); }
.field-hint { margin-left: var(--sp-8); font-size: var(--el-font-size-small); color: var(--el-text-color-secondary); line-height: var(--lh-normal); }
.save-row { margin-top: var(--sp-20); }
</style>
