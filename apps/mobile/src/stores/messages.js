import { defineStore } from 'pinia';

const READ_KEY = 'wb_mobile_msg_read_v1';

const MESSAGES = [
  { id: 1, icon: 'notice', title: '站长通知 · 午高峰运力调整', sub: '10:02 · 点击查看详情', unread: true },
  { id: 2, icon: 'bell', title: '系统提醒 · 2 条申诉即将超时', sub: '09:30 · 请尽快处理', unread: true },
  { id: 3, icon: 'bell', title: '昨日考勤报表已生成', sub: '昨天 22:00 · 可在报表导出查看', unread: false },
];

function readReadIds() {
  try {
    const raw = uni.getStorageSync(READ_KEY);
    const ids = raw && typeof raw === 'object' ? raw.ids : null;
    return Array.isArray(ids) ? ids : [];
  } catch (e) {
    return [];
  }
}

function persistReadIds(ids) {
  try { uni.setStorageSync(READ_KEY, { ids }); } catch (e) { /* 存储不可用时仅保留内存态 */ }
}

export const useMessagesStore = defineStore('mobileMessages', {
  state: () => ({
    items: MESSAGES.map((m) => ({ ...m })),
    readIds: readReadIds(),
  }),
  getters: {
    unreadCount: (s) => s.items.filter((m) => m.unread && !s.readIds.includes(m.id)).length,
    displayItems: (s) => s.items.map((m) => ({ ...m, unread: m.unread && !s.readIds.includes(m.id) })),
  },
  actions: {
    markRead(id) {
      if (this.readIds.includes(id)) return;
      this.readIds = [...this.readIds, id];
      persistReadIds(this.readIds);
    },
  },
});
