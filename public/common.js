// 共用小工具
export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const api = async (url, opt = {}) => {
  const r = await fetch(url, { ...opt, headers: { "content-type": "application/json" }, body: opt.body && JSON.stringify(opt.body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
  return r.json();
};
export const hms = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : String(m).padStart(2, "0")) + ":" + String(x).padStart(2, "0");
};
export const dateStr = (iso) => { const d = new Date(iso); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
export const STATUS = { recording: ["录音中", "rec"], done: ["已完成", "done"], interrupted: ["已中断", "int"], queued: ["等待精修", "ref"], refining: ["精修中", "ref"] };

// 极简 Markdown（笔记用）：标题、列表、粗体、行内代码、段落
export function md(src) {
  const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`(.+?)`/g, "<code>$1</code>");
  let out = "", list = false;
  for (const raw of String(src).split("\n")) {
    const l = raw.trimEnd();
    const h = l.match(/^(#{1,4})\s+(.*)/), li = l.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    if (!li && list) { out += "</ul>"; list = false; }
    if (h) out += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
    else if (li) { if (!list) { out += "<ul>"; list = true; } out += `<li>${inline(li[1].replace(/^\[( |x)\]\s*/i, (m, x) => (x === " " ? "☐ " : "☑ ")))}</li>`; }
    else if (l.trim()) out += `<p>${inline(l)}</p>`;
  }
  return out + (list ? "</ul>" : "");
}

// Chrome 内建翻译（en → zh-Hant）。需 Chrome 138+
export async function makeTranslator(onStatus = () => {}) {
  if (!("Translator" in self)) { onStatus("此浏览器不支持内建翻译（需 Chrome 138+）"); return null; }
  const opts = { sourceLanguage: "en", targetLanguage: "zh-Hant" };
  const av = await Translator.availability(opts);
  if (av === "unavailable") { onStatus("翻译不可用（语言包不支持）"); return null; }
  if (av !== "available") onStatus("正在下载中文翻译语言包…");
  const t = await Translator.create({
    ...opts,
    monitor(m) { m.addEventListener("downloadprogress", (e) => onStatus(`下载翻译语言包 ${Math.round(e.loaded * 100)}%`)); },
  });
  onStatus("");
  return t;
}
