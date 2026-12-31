import { t } from "./i18n.js";
const KEY = "exportPrefs";
const DEF = { lang: "en", format: "txt", ts: true, starred: false };
let el;
function build() {
  el = document.createElement("div");
  el.className = "mask";
  el.id = "expMask";
  el.innerHTML = `<form class="modal" id="expForm">
    <h2>⬇ ${t("exp.title")}</h2>
    <div class="field"><label>${t("exp.content")}</label>
      <label class="check"><input type="radio" name="lang" value="en"> ${t("exp.en")}</label>
      <label class="check"><input type="radio" name="lang" value="zh"> ${t("exp.zh")}</label>
      <label class="check"><input type="radio" name="lang" value="both"> ${t("exp.both")}</label></div>
    <div class="field"><label>${t("exp.format")}</label><select name="format">
      <option value="txt">${t("exp.txt")}</option><option value="md">Markdown (.md)</option>
      <option value="srt">${t("exp.srt")}</option><option value="vtt">${t("exp.vtt")}</option>
      <option value="pdf">${t("exp.pdfP")}</option></select></div>
    <div class="field"><label>${t("exp.options")}</label>
      <label class="check"><input type="checkbox" name="ts"> ${t("exp.ts")}</label>
      <label class="check"><input type="checkbox" name="starred"> ${t("exp.starred")}</label></div>
    <div class="hint" id="expHint"></div>
    <div class="act"><button type="button" id="expCancel">${t("btn.cancel")}</button><button class="primary" id="expGo">${t("btn.export")}</button></div>
  </form>`;
  document.body.append(el);
  const f = el.querySelector("form");
  const sync = () => {
    const sub = f.format.value === "srt" || f.format.value === "vtt";
    f.ts.disabled = sub;
  };
  f.format.onchange = sync;
  el.querySelector("#expCancel").onclick = () => el.classList.remove("show");
  el.onclick = (e) => {
    if (e.target === el) el.classList.remove("show");
  };
  f.onsubmit = (e) => {
    e.preventDefault();
    const p = {
      lang: f.lang.value || "en",
      format: f.format.value,
      ts: f.ts.checked,
      starred: f.starred.checked,
    };
    localStorage[KEY] = JSON.stringify(p);
    const url = `/api/sessions/${el.dataset.id}/export?format=${p.format}&lang=${p.lang}&ts=${p.ts ? 1 : 0}&starred=${p.starred ? 1 : 0}`;
    if (p.format === "pdf") window.open(url, "_blank");
    else location.href = url;
    el.querySelector("#expHint").textContent = p.lang !== "en" ? t("exp.willTranslate") : "";
    setTimeout(() => el.classList.remove("show"), p.lang !== "en" ? 1500 : 0);
  };
  f._sync = sync;
}
export function openExport(id) {
  if (!el) build();
  let p = DEF;
  try {
    p = { ...DEF, ...JSON.parse(localStorage[KEY] || "{}") };
  } catch {}
  const f = el.querySelector("form");
  el.dataset.id = id;
  f.querySelector(
    `input[name=lang][value="${["en", "zh", "both"].includes(p.lang) ? p.lang : "en"}"]`,
  ).checked = true;
  f.format.value = p.format;
  f.ts.checked = p.ts;
  f.starred.checked = p.starred;
  f._sync();
  el.querySelector("#expHint").textContent = "";
  el.classList.add("show");
}
