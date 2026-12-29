// 导出对话框（详情页与首页共用）。第一次预设：只有英文；之后记住上次选择。
const KEY = "exportPrefs";
const DEF = { lang: "en", format: "txt", ts: true, starred: false };
let el;
function build() {
  el = document.createElement("div");
  el.className = "mask"; el.id = "expMask";
  el.innerHTML = `<form class="modal" id="expForm">
    <h2>⬇ 导出逐字稿</h2>
    <div class="field"><label>内容</label>
      <label class="check"><input type="radio" name="lang" value="en"> 只有英文</label>
      <label class="check"><input type="radio" name="lang" value="zh"> 只有中文</label>
      <label class="check"><input type="radio" name="lang" value="both"> 中英对照</label></div>
    <div class="field"><label>格式</label><select name="format">
      <option value="txt">TXT 纯文字</option><option value="md">Markdown (.md)</option>
      <option value="srt">SRT 字幕</option><option value="vtt">VTT 字幕</option>
      <option value="pdf">PDF（打开列印页 → 另存为 PDF）</option></select></div>
    <div class="field"><label>选项</label>
      <label class="check"><input type="checkbox" name="ts"> 包含时间戳</label>
      <label class="check"><input type="checkbox" name="starred"> 只导出 ⭐ 重点句</label></div>
    <div class="hint" id="expHint"></div>
    <div class="act"><button type="button" id="expCancel">取消</button><button class="primary" id="expGo">导出</button></div>
  </form>`;
  document.body.append(el);
  const f = el.querySelector("form");
  const sync = () => { const sub = f.format.value === "srt" || f.format.value === "vtt"; f.ts.disabled = sub; };
  f.format.onchange = sync;
  el.querySelector("#expCancel").onclick = () => el.classList.remove("show");
  el.onclick = (e) => { if (e.target === el) el.classList.remove("show"); };
  f.onsubmit = (e) => {
    e.preventDefault();
    const p = { lang: f.lang.value || "en", format: f.format.value, ts: f.ts.checked, starred: f.starred.checked };
    localStorage[KEY] = JSON.stringify(p);
    const url = `/api/sessions/${el.dataset.id}/export?format=${p.format}&lang=${p.lang}&ts=${p.ts ? 1 : 0}&starred=${p.starred ? 1 : 0}`;
    if (p.format === "pdf") window.open(url, "_blank");
    else location.href = url;
    el.querySelector("#expHint").textContent = p.lang !== "en" ? "没有中文的句子会先翻译（最多约 1 分钟），翻不了的会标示「（未翻译）」。" : "";
    setTimeout(() => el.classList.remove("show"), p.lang !== "en" ? 1500 : 0);
  };
  f._sync = sync;
}
export function openExport(id) {
  if (!el) build();
  let p = DEF; try { p = { ...DEF, ...JSON.parse(localStorage[KEY] || "{}") }; } catch {}
  const f = el.querySelector("form");
  el.dataset.id = id;
  f.querySelector(`input[name=lang][value="${p.lang}"]`).checked = true;
  f.format.value = p.format; f.ts.checked = p.ts; f.starred.checked = p.starred; f._sync();
  el.querySelector("#expHint").textContent = "";
  el.classList.add("show");
}
