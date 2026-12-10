import { ref, watch } from 'vue';

const STORAGE_KEY = 'aeolus-bi-prefs';
const DEFAULTS = { lang: 'zh-CN', timezone: 'Asia/Shanghai', theme: 'light' };

function read() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export const biPrefs = ref(read());

export function setBiPref(key, value) {
  biPrefs.value = { ...biPrefs.value, [key]: value };
}

export function resetBiPrefs() {
  biPrefs.value = { ...DEFAULTS };
}

export function formatBiTime(value, options = {}) {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat(biPrefs.value.lang, {
      timeZone: biPrefs.value.timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      ...options,
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function applyTheme(theme) {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.biTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.biLang = biPrefs.value.lang;
}

watch(() => biPrefs.value, (next) => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* 隐私模式下忽略 */ }
  applyTheme(next.theme);
}, { deep: true, immediate: true });
