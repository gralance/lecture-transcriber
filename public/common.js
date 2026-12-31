import { t, getLang, setLang } from "./i18n.js";
export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
export const api = async (url, opt = {}) => {
  const r = await fetch(url, {
    ...opt,
    headers: { "content-type": "application/json" },
    body: opt.body && JSON.stringify(opt.body),
  });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
  return r.json();
};
export const syncUiLang = () =>
  api("/api/config")
    .then((c) => {
      if (c.uiLang && c.uiLang !== getLang()) {
        setLang(c.uiLang);
        location.reload();
      }
    })
    .catch(() => {});
export const hms = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    x = s % 60;
  return (
    (h ? h + ":" + String(m).padStart(2, "0") : String(m).padStart(2, "0")) + ":" + String(x).padStart(2, "0")
  );
};
export { fmtDate as dateStr } from "./i18n.js";
export const STATUS = {
  recording: [null, "rec"],
  done: [null, "done"],
  interrupted: [null, "int"],
  queued: [null, "ref"],
  refining: [null, "ref"],
};
export const statusText = (st) => (STATUS[st] ? t("status." + st) : st || "");

export function md(src) {
  const inline = (t) =>
    esc(t)
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/`(.+?)`/g, "<code>$1</code>");
  let out = "",
    list = false;
  for (const raw of String(src).split("\n")) {
    const l = raw.trimEnd();
    const h = l.match(/^(#{1,4})\s+(.*)/),
      li = l.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    if (!li && list) {
      out += "</ul>";
      list = false;
    }
    if (h) out += `<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`;
    else if (li) {
      if (!list) {
        out += "<ul>";
        list = true;
      }
      out += `<li>${inline(li[1].replace(/^\[( |x)\]\s*/i, (m, x) => (x === " " ? "☐ " : "☑ ")))}</li>`;
    } else if (l.trim()) out += `<p>${inline(l)}</p>`;
  }
  return out + (list ? "</ul>" : "");
}

export const BUILTIN_MIC = /MacBook|Built-in|內建|內建/i;
export async function findBuiltinMic() {
  const pick = (devs) =>
    devs.find(
      (d) =>
        d.kind === "audioinput" &&
        d.deviceId !== "default" &&
        d.deviceId !== "communications" &&
        BUILTIN_MIC.test(d.label),
    );
  let devs = await navigator.mediaDevices.enumerateDevices();
  if (!devs.some((d) => d.kind === "audioinput" && d.label)) {
    (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
    devs = await navigator.mediaDevices.enumerateDevices();
  }
  return pick(devs) || null;
}
