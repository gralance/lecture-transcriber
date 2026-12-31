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
const safe = (s) => (s || "lecture").replace(/[/\\:*?"<>|]+/g, "_").trim();
const escHtml = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

export const MISSING_ZH = "（未翻譯）";
const LANG_LABEL = { en: "英文", zh: "中文", both: "中英對照" };

const HTML_STYLE = `body{font:15px/1.6 -apple-system,"PingFang TC",sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#111}
h1{font-size:22px;margin:0 0 4px}.sub{color:#666;margin-bottom:20px}.ln{margin:0 0 10px;break-inside:avoid}
.t{color:#888;font-size:12px;margin-right:6px;font-variant-numeric:tabular-nums}.zh{color:#333}.star{background:#fff7d6}
@media print{.noprint{display:none}body{margin:0 auto}}`;

const endOf = (l) => l.end ?? l.start + 2;

function txtLine(ctx, l) {
  const [a, b] = ctx.text(l);
  return `${ctx.timestamps ? `[${mmss(l.start)}] ` : ""}${l.star ? "★ " : ""}${a}` + (b ? `\n${b}` : "");
}

function mdLine(ctx, l) {
  const [a, b] = ctx.text(l);
  return (
    `${ctx.timestamps ? `**[${mmss(l.start)}]** ` : ""}${l.star ? "⭐ " : ""}${a}` + (b ? `\n> ${b}` : "")
  );
}

function htmlLine(ctx, l) {
  const [a, b] = ctx.text(l);
  const time = ctx.timestamps ? `<span class="t">${mmss(l.start)}</span>` : "";
  const zh = b ? `<div class="zh">${escHtml(b)}</div>` : "";
  return `<div class="ln${l.star ? " star" : ""}">${time}${l.star ? "⭐ " : ""}<span>${escHtml(a)}</span>${zh}</div>`;
}

function renderHtml(ctx) {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${escHtml(ctx.title)}</title><style>
${HTML_STYLE}</style></head><body>
<p class="noprint" style="color:#888">在列印對話方塊的「目的地」選「另存為 PDF」即可存成 PDF。</p>
<h1>${escHtml(ctx.title)}</h1><div class="sub">${escHtml(ctx.sub)}</div>
${ctx.lines.map((l) => htmlLine(ctx, l)).join("\n")}
<script>addEventListener('load',()=>setTimeout(()=>print(),300))</script></body></html>`;
}

const cue = (ctx, l, sep) => `${ts(l.start, sep)} --> ${ts(endOf(l), sep)}\n${ctx.text(l).join("\n")}\n`;

const RENDERERS = {
  txt: {
    mime: "text/plain",
    ext: "txt",
    render: (ctx) =>
      `${ctx.title}\n${ctx.sub ? ctx.sub + "\n" : ""}\n` +
      ctx.lines.map((l) => txtLine(ctx, l)).join(ctx.lang === "both" ? "\n\n" : "\n") +
      "\n",
  },
  md: {
    mime: "text/markdown",
    ext: "md",
    render: (ctx) =>
      `# ${ctx.title}\n\n` +
      (ctx.sub ? `*${ctx.sub}*\n\n` : "") +
      ctx.lines.map((l) => mdLine(ctx, l)).join("\n\n") +
      "\n",
  },
  srt: {
    mime: "application/x-subrip",
    ext: "srt",
    render: (ctx) => ctx.lines.map((l, k) => `${k + 1}\n${cue(ctx, l, ",")}`).join("\n"),
  },
  vtt: {
    mime: "text/vtt",
    ext: "vtt",
    render: (ctx) => "WEBVTT\n\n" + ctx.lines.map((l) => cue(ctx, l, ".")).join("\n"),
  },
  html: { mime: "text/html", ext: "html", render: renderHtml },
};
RENDERERS.pdf = RENDERERS.html;

export function resolveExportRequest(format, opts) {
  const legacy = !opts;
  const o = { ...(opts || {}) };
  const legacyFormat = format === "bilingual-md" || format === "bilingual";
  if (legacyFormat) o.lang = "both";
  const fmt = legacyFormat ? "md" : format;
  const lang = o.lang || (legacy && (fmt === "srt" || fmt === "vtt") ? "both" : "en");
  if (!LANG_LABEL[lang]) throw new Error("unknown lang " + lang);
  return { format: fmt, opts: o, lang, legacy, legacyBi: legacyFormat && legacy };
}

export function lineText(lang, legacy) {
  const zh = (l) => l.zh || (legacy ? "" : MISSING_ZH);
  const parts = (l) => {
    if (l.lang === "zh" || lang === "en") return [l.en];
    return lang === "zh" ? [zh(l)] : [l.en, zh(l)];
  };
  return (l) => parts(l).filter(Boolean);
}

export function selectLines(lines, starredOnly) {
  const withText = lines.filter((l) => l && l.en);
  return starredOnly ? withText.filter((l) => l.star) : withText;
}

function subtitle(meta, starredOnly) {
  const date = meta.createdAt ? new Date(meta.createdAt).toLocaleDateString("sv-SE") : "";
  return [meta.course, date, starredOnly ? "只含重點句" : ""].filter(Boolean).join(" · ");
}

function exportFilename(base, req, ext) {
  if (req.legacyBi) return `${base}.zh-en.md`;
  if (req.legacy) return `${base}.${ext}`;
  return `${base}（${LANG_LABEL[req.lang]}${req.opts.starredOnly ? "·重點" : ""}）.${ext}`;
}

export function renderExport(meta, allLines, req) {
  const renderer = RENDERERS[req.format];
  if (!renderer) throw new Error("unknown format " + req.format);
  const lines = selectLines(allLines, req.opts.starredOnly);
  const ctx = {
    title: meta.title,
    sub: subtitle(meta, req.opts.starredOnly),
    lines,
    lang: req.lang,
    timestamps: req.opts.timestamps !== false,
    text: lineText(req.lang, req.legacy),
  };
  const base = safe(`${meta.course ? meta.course + " - " : ""}${meta.title}`);
  return {
    filename: exportFilename(base, req, renderer.ext),
    mime: renderer.mime + "; charset=utf-8",
    data: renderer.render(ctx),
    missingZh: req.lang === "en" ? 0 : lines.filter((l) => !l.zh).length,
  };
}

async function readSession(dir) {
  const meta = JSON.parse(await fs.readFile(path.join(dir, "meta.json"), "utf8").catch(() => "{}"));
  const { lines = [] } = JSON.parse(await fs.readFile(path.join(dir, "transcript.json"), "utf8"));
  return { meta: { ...meta, title: meta.title || path.basename(dir) }, lines };
}

export async function exportSession(dir, format = "txt", opts) {
  const req = resolveExportRequest(format, opts);
  const { meta, lines } = await readSession(dir);
  return renderExport(meta, lines, req);
}
