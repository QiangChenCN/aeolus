<template>
  <el-popover placement="bottom-end" trigger="hover" :width="220" :show-after="100" popper-class="uc-popper">
    <template #reference>
      <span class="uc-trigger">
        <el-avatar class="uc-avatar" size="small" :src="auth.avatar || undefined">
          <template v-if="auth.name || auth.user">{{ displayName.charAt(0).toUpperCase() }}</template>
          <el-icon v-else><User /></el-icon>
        </el-avatar>
        <span class="uc-meta">
          <span class="uc-name">{{ displayName }}</span>
        </span>
        <el-icon class="uc-arrow"><ArrowDown /></el-icon>
      </span>
    </template>
    <div class="uc-pop">
      <div class="uc-pop-head">
        <div class="uc-pop-user">{{ auth.user || '未登录' }}</div>
        <div class="uc-pop-role" v-if="auth.role">{{ roleLabel }}</div>
        <div class="uc-pop-phone" v-if="maskedPhone">{{ maskedPhone }}</div>
      </div>
      <div class="uc-menu">
        <button type="button" class="uc-menu-item" @click="goProfile">
          <el-icon><User /></el-icon>
          <span>个人中心</span>
        </button>
        <button type="button" class="uc-menu-item" @click="goChangePw">
          <el-icon><Lock /></el-icon>
          <span>修改密码</span>
        </button>
        <button type="button" class="uc-menu-item" @click="toMobile">
          <el-icon><Cellphone /></el-icon>
          <span>前往移动版</span>
        </button>
      </div>
      <div class="uc-menu uc-menu--foot">
        <button type="button" class="uc-menu-item uc-menu-item--danger" @click="onLogout">
          <el-icon><SwitchButton /></el-icon>
          <span>退出登录</span>
        </button>
      </div>
    </div>
  </el-popover>
</template>

<script setup>
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../../stores/auth.js';
import { setManualView, targetPath } from '../../utils/view-mode.js';

const router = useRouter();
const auth = useAuthStore();
const displayName = computed(() => auth.name || auth.user || '未登录');
const roleLabel = computed(() => (auth.role === 'admin' ? '管理员' : '用户'));
const maskedPhone = computed(() => {
  const p = auth.phone || '';
  return /^1[3-9]\d{9}$/.test(p) ? `${p.slice(0, 3)}****${p.slice(7)}` : p;
});

function goProfile() { router.push({ name: 'profile' }); }
function goChangePw() {
  // t 让连续点击都能触发目标页的 query watcher（相同 query 不会触发导航）
  router.push({ name: 'profile', query: { action: 'change-pw', t: String(Date.now()) } });
}

// 手动切到移动版：记住偏好（若与 UA 一致则不记），并跳到当前路由对应的移动页面。
function toMobile() {
  setManualView('mobile');
  window.location.replace(targetPath('desktop', window.location.pathname, window.location.search));
}

function onLogout() {
  auth.signout().catch(() => {});
  ElMessage.success('已退出登录');
}
</script>

<style scoped>
.uc-trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-12);
  padding: var(--sp-4) var(--sp-10);
  border: 1px solid var(--el-border-color-lighter);
  border-radius: var(--r-pill);
  background: var(--el-bg-color);
  cursor: pointer;
  outline: none;
}
.uc-trigger:hover { border-color: var(--el-color-primary); }
.uc-avatar {
  flex: none;
  background-color: var(--el-color-primary);
  color: #fff;
}
.uc-meta {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
  text-align: left;
}
.uc-name {
  font-weight: var(--fw-semibold);
  color: var(--el-text-color-primary);
  font-size: var(--el-font-size-small);
}
.uc-arrow { margin-left: var(--sp-4); color: var(--el-text-color-secondary); }
.uc-pop-head {
  padding: 0 var(--sp-10) var(--sp-8);
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.uc-pop-user {
  font-weight: var(--fw-semibold);
  color: var(--el-text-color-primary);
  font-size: var(--el-font-size-small);
}
.uc-pop-role { margin-top: 2px; color: var(--el-color-primary); font-size: 11px; }
.uc-pop-phone { margin-top: 2px; color: var(--el-text-color-secondary); font-size: 11px; }
.uc-menu { display: flex; flex-direction: column; padding-top: var(--sp-6); }
.uc-menu--foot { margin-top: var(--sp-6); padding-top: var(--sp-6); border-top: 1px solid var(--el-border-color-lighter); }
.uc-menu-item {
  display: flex;
  align-items: center;
  gap: var(--sp-8);
  width: 100%;
  padding: var(--sp-8) var(--sp-10);
  border: none;
  border-radius: var(--el-border-radius-base);
  background: transparent;
  color: var(--el-text-color-regular);
  font-size: var(--el-font-size-base);
  cursor: pointer;
}
.uc-menu-item:hover { background: var(--el-fill-color-light); color: var(--el-color-primary); }
.uc-menu-item--danger { color: var(--el-color-danger); }
.uc-menu-item--danger:hover { color: var(--el-color-danger); }
</style>
