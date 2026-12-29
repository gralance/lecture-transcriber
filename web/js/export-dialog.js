// 匯出對話框：第一次預設「只有英文」，之後記住上次選擇
import { exportSession } from './export.js';
import { download } from './common.js';
const KEY = 'exportPrefs';
const DEF = { lang: 'en', format: 'txt', ts: true, starred: false };
let el, cur;
function build() {
  el = document.createElement('div');
  el.className = 'mask';
  el.innerHTML = `<form class="modal">
    <h2>匯出逐字稿</h2>
    <div class="field"><label>內容</label>
      <label class="check"><input type="radio" name="lang" value="en"> 只有英文</label>
      <label class="check"><input type="radio" name="lang" value="zh"> 只有中文</label>
      <label class="check"><input type="radio" name="lang" value="both"> 中英對照</label></div>
    <div class="field"><label>格式</label><select name="format">
      <option value="txt">TXT 純文字</option><option value="md">Markdown (.md)</option>
      <option value="srt">SRT 字幕</option><option value="vtt">VTT 字幕</option>
      <option value="pdf">PDF（開啟列印頁 → 儲存為 PDF）</option></select></div>
    <div class="field"><label>選項</label>
      <label class="check"><input type="checkbox" name="ts"> 包含時間戳</label>
      <label class="check"><input type="checkbox" name="starred"> 只匯出 ⭐ 重點句</label></div>
    <div class="hint" data-hint></div>
    <div class="act"><button type="button" data-cancel>取消</button><button class="primary">匯出</button></div>
  </form>`;
  document.body.append(el);
  const f = el.querySelector('form');
  const sync = () => { f.ts.disabled = f.format.value === 'srt' || f.format.value === 'vtt'; };
  f.format.onchange = sync; f._sync = sync;
  el.querySelector('[data-cancel]').onclick = () => el.classList.remove('show');
  el.onclick = (e) => { if (e.target === el) el.classList.remove('show'); };
  f.onsubmit = (e) => {
    e.preventDefault();
    const p = { lang: f.lang.value || 'en', format: f.format.value, ts: f.ts.checked, starred: f.starred.checked };
    localStorage[KEY] = JSON.stringify(p);
    const r = exportSession(cur, p.format, { lang: p.lang, timestamps: p.ts, starredOnly: p.starred });
    if (p.format === 'pdf') {
      // 在使用者點擊當下開新視窗（避免 iOS 擋彈出視窗）
      const w = window.open('', '_blank');
      if (w) { w.document.open(); w.document.write(r.data); w.document.close(); }
      else download(r.filename, r.data, r.mime);
    } else download(r.filename, r.data, r.mime);
    const hint = r.missingZh ? `有 ${r.missingZh} 句還沒有中文，已標示「（未翻譯）」。可先在頁面上按「補翻譯」。` : '';
    el.querySelector('[data-hint]').textContent = hint;
    setTimeout(() => el.classList.remove('show'), hint ? 2500 : 0);
  };
}
export function openExport(session) {
  if (!el) build();
  cur = session;
  let p = DEF; try { p = { ...DEF, ...JSON.parse(localStorage[KEY] || '{}') }; } catch {}
  const f = el.querySelector('form');
  f.querySelector(`input[name=lang][value="${p.lang}"]`).checked = true;
  f.format.value = p.format; f.ts.checked = p.ts; f.starred.checked = p.starred; f._sync();
  el.querySelector('[data-hint]').textContent = '';
  el.classList.add('show');
}
