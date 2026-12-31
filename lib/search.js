import fs from "node:fs/promises";
import path from "node:path";

const cache = new Map();
async function load(file) {
  const st = await fs.stat(file);
  const c = cache.get(file);
  if (c && c.mtime === st.mtimeMs) return c.data;
  const data = JSON.parse(await fs.readFile(file, "utf8"));
  cache.set(file, { mtime: st.mtimeMs, data });
  return data;
}
async function sessions(root) {
  const out = [];
  for (const c of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!c.isDirectory() || c.name.startsWith(".")) continue;
    for (const s of await fs.readdir(path.join(root, c.name), { withFileTypes: true }).catch(() => []))
      if (s.isDirectory() && !s.name.startsWith(".")) out.push(`${c.name}/${s.name}`);
  }
  return out;
}
function snippet(text, idx, len, w = 60) {
  const a = Math.max(0, idx - w),
    b = Math.min(text.length, idx + len + w);
  return (
    (a ? "…" : "") +
    text.slice(a, idx) +
    "«" +
    text.slice(idx, idx + len) +
    "»" +
    text.slice(idx + len, b) +
    (b < text.length ? "…" : "")
  );
}

export function compileQuery(query) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return null;
  const terms = q.split(/\s+/).filter(Boolean);
  const wordRe = new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  return { q, terms, wordRe };
}

export function matchText(text, { q, terms, wordRe }) {
  const low = text.toLowerCase();
  const pos = low.indexOf(q);
  if (pos >= 0) return { score: 10 + (wordRe.test(low) ? 5 : 0), pos, len: q.length };
  if (terms.length > 1 && terms.every((w) => low.includes(w))) {
    const p = low.indexOf(terms[0]);
    return { score: 5, pos: p, len: p === pos ? q.length : terms[0].length };
  }
  return null;
}

function lineHit(l, query) {
  for (const field of ["en", "zh"]) {
    const text = l[field];
    if (!text) continue;
    const m = matchText(text, query);
    if (m) return { field, text, ...m, score: m.score + (l.star ? 3 : 0) };
  }
  return null;
}

export function sessionHits(id, meta, lines, query) {
  const hits = [];
  for (const l of lines || []) {
    const h = lineHit(l, query);
    if (!h) continue;
    hits.push({
      id,
      title: meta.title || id,
      course: meta.course || id.split("/")[0],
      createdAt: meta.createdAt,
      i: l.i,
      start: l.start,
      field: h.field,
      score: h.score,
      snippet: snippet(h.text, h.pos, h.len),
    });
  }
  return hits;
}

async function loadSession(dir) {
  let t;
  try {
    t = await load(path.join(dir, "transcript.json"));
  } catch {
    return null;
  }
  const meta = await load(path.join(dir, "meta.json")).catch(() => ({}));
  return { t, meta };
}

const byRelevance = (a, b) =>
  b.score - a.score || String(b.createdAt).localeCompare(String(a.createdAt)) || a.start - b.start;

export async function searchAll(root, query, { limit = 200 } = {}) {
  const compiled = compileQuery(query);
  if (!compiled) return [];
  const perSession = await Promise.all(
    (await sessions(root)).map(async (id) => {
      const s = await loadSession(path.join(root, id));
      return s ? sessionHits(id, s.meta, s.t.lines, compiled) : [];
    }),
  );
  return perSession.flat().sort(byRelevance).slice(0, limit);
}
