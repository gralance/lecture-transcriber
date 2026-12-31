import { t } from "./i18n.js";
import { exportSession } from "./export.js";
import { download } from "./common.js";
const KEY = "exportPrefs";
const DEF = { lang: "en", format: "txt", ts: true, starred: false };
let el, cur;
const modalHtml = () => `<form class="modal">
    <h2>${t("exp.title")}</h2>
    <div class="field"><label>${t("exp.content")}</label>
      <label class="check"><input type="radio" name="lang" value="en"> ${t("exp.en")}</label>
      <label class="check"><input type="radio" name="lang" value="zh"> ${t("exp.zh")}</label>
      <label class="check"><input type="radio" name="lang" value="both"> ${t("exp.both")}</label></div>
    <div class="field"><label>${t("exp.format")}</label><select name="format">
      <option value="txt">${t("exp.txt")}</option><option value="md">Markdown (.md)</option>
      <option value="srt">${t("exp.srt")}</option><option value="vtt">${t("exp.vtt")}</option>
      <option value="pdf">${t("exp.pdfW")}</option></select></div>
    <div class="field"><label>${t("exp.options")}</label>
      <label class="check"><input type="checkbox" name="ts"> ${t("exp.ts")}</label>
      <label class="check"><input type="checkbox" name="starred"> ${t("exp.starred")}</label></div>
    <div class="hint" data-hint></div>
    <div class="act"><button type="button" data-cancel>${t("btn.cancel")}</button><button class="primary">${t("btn.export")}</button></div>
  </form>`;

const readPrefs = (f) => ({
  lang: f.lang.value || "en",
  format: f.format.value,
  ts: f.ts.checked,
  starred: f.starred.checked,
});

function printInNewWindow(r) {
  const w = window.open("", "_blank");
  if (!w) return download(r.filename, r.data, r.mime);
  w.document.open();
  w.document.write(r.data.replace(/<script>[\s\S]*?<\/script>/g, ""));
  w.document.close();
  setTimeout(() => {
    try {
      w.focus();
      w.print();
    } catch {}
  }, 400);
}

function submitExport(f) {
  const p = readPrefs(f);
  localStorage[KEY] = JSON.stringify(p);
  const r = exportSession(cur, p.format, { lang: p.lang, timestamps: p.ts, starredOnly: p.starred });
  if (p.format === "pdf") printInNewWindow(r);
  else download(r.filename, r.data, r.mime);
  const hint = r.missingZh ? t("exp.missingZh", { n: r.missingZh }) : "";
  el.querySelector("[data-hint]").textContent = hint;
  setTimeout(() => el.classList.remove("show"), hint ? 2500 : 0);
}

function build() {
  el = document.createElement("div");
  el.className = "mask";
  el.innerHTML = modalHtml();
  document.body.append(el);
  const f = el.querySelector("form");
  const sync = () => {
    f.ts.disabled = f.format.value === "srt" || f.format.value === "vtt";
  };
  f.format.onchange = sync;
  f._sync = sync;
  el.querySelector("[data-cancel]").onclick = () => el.classList.remove("show");
  el.onclick = (e) => {
    if (e.target === el) el.classList.remove("show");
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    submitExport(f);
  };
}
export function openExport(session) {
  if (!el) build();
  cur = session;
  let p = DEF;
  try {
    p = { ...DEF, ...JSON.parse(localStorage[KEY] || "{}") };
  } catch {}
  const f = el.querySelector("form");
  f.querySelector(
    `input[name=lang][value="${["en", "zh", "both"].includes(p.lang) ? p.lang : "en"}"]`,
  ).checked = true;
  f.format.value = p.format;
  f.ts.checked = p.ts;
  f.starred.checked = p.starred;
  f._sync();
  el.querySelector("[data-hint]").textContent = "";
  el.classList.add("show");
}
