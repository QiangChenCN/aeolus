import { computed } from 'vue';
import { useAuthStore } from '@shared/stores/auth.js';

/** BI 页面统一权限口径：backend 的 bi:edit / bi:admin 功能闸门在前端同步收敛。 */
export function useBiPerm() {
  const auth = useAuthStore();
  return {
    canEdit: computed(() => auth.hasPerm('bi:edit') || auth.hasPerm('bi:admin')),
    canAdmin: computed(() => auth.hasPerm('bi:admin')),
  };
}
