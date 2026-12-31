import fs from "node:fs/promises";
import path from "node:path";

const pad = (n, w = 2) => String(n).padStart(w, "0");
function ts(sec, sep) {
  const ms = Math.round(sec * 1000);
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}${sep}${pad(ms % 1000, 3)}`;
}
const mmss = (s) =>
  (s >= 3600 ? pad(Math.floor(s / 3600)) + ":" : "") +
  `${pad(Math.floor(s / 60) % 60)}:${pad(Math.floor(s % 60))}`;
const safe = (s) => (s || "lecture").replace(/[\/\\:*?"<>|]+/g, "_").trim();
const escHtml = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

export const MISSING_ZH = "（未翻譯）";
const LANG_LABEL = { en: "英文", zh: "中文", both: "中英對照" };

export async function exportSession(dir, format = "txt", opts) {
  const legacy = !opts;
  opts = { ...(opts || {}) };
  let legacyBi = false;
  if (format === "bilingual-md" || format === "bilingual") {
    format = "md";
    opts.lang = "both";
    legacyBi = legacy;
  }
  const lang = opts.lang || (legacy && (format === "srt" || format === "vtt") ? "both" : "en");
  if (!LANG_LABEL[lang]) throw new Error("unknown lang " + lang);
  const timestamps = opts.timestamps !== false;
  const meta = JSON.parse(await fs.readFile(path.join(dir, "meta.json"), "utf8").catch(() => "{}"));
  let { lines = [] } = JSON.parse(await fs.readFile(path.join(dir, "transcript.json"), "utf8"));
  lines = lines.filter((l) => l && l.en);
  if (opts.starredOnly) lines = lines.filter((l) => l.star);
  const title = meta.title || path.basename(dir);
  const base = safe(`${meta.course ? meta.course + " - " : ""}${title}`);
  const zh = (l) => l.zh || (legacy ? "" : MISSING_ZH);
  const text = (l) =>
    (l.lang === "zh" ? [l.en] : lang === "en" ? [l.en] : lang === "zh" ? [zh(l)] : [l.en, zh(l)]).filter(
      Boolean,
    );
  const date = meta.createdAt ? new Date(meta.createdAt).toLocaleDateString("sv-SE") : "";
  const sub = [meta.course, date, opts.starredOnly ? "只含重點句" : ""].filter(Boolean).join(" · ");
  let data, mime, ext;
  switch (format) {
    case "txt":
      data =
        `${title}\n${sub ? sub + "\n" : ""}\n` +
        lines
          .map((l) => {
            const [a, b] = text(l);
            return (
              `${timestamps ? `[${mmss(l.start)}] ` : ""}${l.star ? "★ " : ""}${a}` + (b ? `\n${b}` : "")
            );
          })
          .join(lang === "both" ? "\n\n" : "\n") +
        "\n";
      mime = "text/plain";
      ext = "txt";
      break;
    case "md":
      data =
        `# ${title}\n\n` +
        (sub ? `*${sub}*\n\n` : "") +
        lines
          .map((l) => {
            const [a, b] = text(l);
            return (
              `${timestamps ? `**[${mmss(l.start)}]** ` : ""}${l.star ? "⭐ " : ""}${a}` +
              (b ? `\n> ${b}` : "")
            );
          })
          .join("\n\n") +
        "\n";
      mime = "text/markdown";
      ext = "md";
      break;
    case "srt":
      data = lines
        .map(
          (l, k) =>
            `${k + 1}\n${ts(l.start, ",")} --> ${ts(l.end ?? l.start + 2, ",")}\n${text(l).join("\n")}\n`,
        )
        .join("\n");
      mime = "application/x-subrip";
      ext = "srt";
      break;
    case "vtt":
      data =
        "WEBVTT\n\n" +
        lines
          .map((l) => `${ts(l.start, ".")} --> ${ts(l.end ?? l.start + 2, ".")}\n${text(l).join("\n")}\n`)
          .join("\n");
      mime = "text/vtt";
      ext = "vtt";
      break;
    case "html":
    case "pdf":
      data = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${escHtml(title)}</title><style>
body{font:15px/1.6 -apple-system,"PingFang TC",sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#111}
h1{font-size:22px;margin:0 0 4px}.sub{color:#666;margin-bottom:20px}.ln{margin:0 0 10px;break-inside:avoid}
.t{color:#888;font-size:12px;margin-right:6px;font-variant-numeric:tabular-nums}.zh{color:#333}.star{background:#fff7d6}
@media print{.noprint{display:none}body{margin:0 auto}}</style></head><body>
<p class="noprint" style="color:#888">在列印對話方塊的「目的地」選「另存為 PDF」即可存成 PDF。</p>
<h1>${escHtml(title)}</h1><div class="sub">${escHtml(sub)}</div>
${lines
  .map((l) => {
    const [a, b] = text(l);
    return `<div class="ln${l.star ? " star" : ""}">${timestamps ? `<span class="t">${mmss(l.start)}</span>` : ""}${l.star ? "⭐ " : ""}<span>${escHtml(a)}</span>${b ? `<div class="zh">${escHtml(b)}</div>` : ""}</div>`;
  })
  .join("\n")}
<script>addEventListener('load',()=>setTimeout(()=>print(),300))</script></body></html>`;
      mime = "text/html";
      ext = "html";
      break;
    default:
      throw new Error("unknown format " + format);
  }
  const filename = legacyBi
    ? `${base}.zh-en.md`
    : legacy
      ? `${base}.${ext}`
      : `${base}（${LANG_LABEL[lang]}${opts.starredOnly ? "·重點" : ""}）.${ext}`;
  return {
    filename,
    mime: mime + "; charset=utf-8",
    data,
    missingZh: lang === "en" ? 0 : lines.filter((l) => !l.zh).length,
  };
}
