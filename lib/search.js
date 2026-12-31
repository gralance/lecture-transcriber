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

export async function searchAll(root, query, { limit = 200 } = {}) {
  const q = (query || "").trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const wordRe = new RegExp(`\\b${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  const results = [];
  await Promise.all(
    (await sessions(root)).map(async (id) => {
      const dir = path.join(root, id);
      let t,
        meta = {};
      try {
        t = await load(path.join(dir, "transcript.json"));
      } catch {
        return;
      }
      try {
        meta = await load(path.join(dir, "meta.json"));
      } catch {}
      for (const l of t.lines || []) {
        for (const field of ["en", "zh"]) {
          const text = l[field];
          if (!text) continue;
          const low = text.toLowerCase();
          let score = 0,
            pos = low.indexOf(q);
          if (pos >= 0) score = 10 + (wordRe.test(low) ? 5 : 0);
          else if (terms.length > 1 && terms.every((w) => low.includes(w))) {
            score = 5;
            pos = low.indexOf(terms[0]);
          } else continue;
          if (l.star) score += 3;
          results.push({
            id,
            title: meta.title || id,
            course: meta.course || id.split("/")[0],
            createdAt: meta.createdAt,
            i: l.i,
            start: l.start,
            field,
            score,
            snippet: snippet(text, pos, pos === low.indexOf(q) ? q.length : terms[0].length),
          });
          break;
        }
      }
    }),
  );
  results.sort(
    (a, b) =>
      b.score - a.score || String(b.createdAt).localeCompare(String(a.createdAt)) || a.start - b.start,
  );
  return results.slice(0, limit);
}
