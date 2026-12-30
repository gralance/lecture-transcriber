import { t } from './i18n.js';
export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": "&#39;" }[c]));
export const hms = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(x).padStart(2, '0');
};
export { fmtDate as dateStr } from './i18n.js';
// 狀態 → [CSS class]；顯示文字用 statusText（依介面語言）
export const STATUS = { recording: [null, 'rec'], done: [null, 'done'], interrupted: [null, 'int'] };
export const statusText = (st) => (STATUS[st] ? t('status.' + st) : st || '');
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// API key：只存在這台裝置的 localStorage，只送到 api.openai.com
const KEY = 'openaiKey';
export const getKey = () => localStorage.getItem(KEY) || '';
export const setKey = (k) => (k ? localStorage.setItem(KEY, k.trim()) : localStorage.removeItem(KEY));
export const maskKey = (k) => (k ? '••••' + k.slice(-4) : t('set.notSet'));

/** 下載文字檔（iOS Safari 13+ 支援 a[download]，會存到「檔案」App） */
export function download(filename, data, mime) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
