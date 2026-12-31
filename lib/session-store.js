import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { isInside } from "./http-util.js";

export async function atomicWrite(file, data) {
  try {
    await fsp.writeFile(file + ".tmp", data);
    await fsp.rename(file + ".tmp", file);
  } catch (e) {
    if (e.code === "ENOENT") return;
    throw e;
  }
}

export const safeName = (s) =>
  String(s || "")
    .replace(/[/\\:*?"<>|]/g, "-")
    .trim()
    .slice(0, 80) || "未命名";

const hhmmss = (s) => {
  s = Math.floor(s);
  return [s / 3600, (s % 3600) / 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, "0")).join(":");
};
const pad2 = (n) => String(n).padStart(2, "0");
const folderStamp = (d) =>
  `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}${pad2(d.getMinutes())}`;

async function forEachLimited(items, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const file = (dir, name) => path.join(dir, name);
const isTrashed = (st, dir) => isInside(st.trashDir, dir);
const label = (st, dir) => path.relative(st.root, dir);
const idOf = (st, dir) => Buffer.from(path.relative(st.root, dir)).toString("base64url");
const visibleDir = (d) => d.isDirectory() && !d.name.startsWith(".");
const readDirents = (dir) => fsp.readdir(dir, { withFileTypes: true }).catch(() => []);

function dirOf(st, id) {
  const dir = path.resolve(st.root, Buffer.from(String(id), "base64url").toString());
  if (!isInside(st.root, dir) || path.relative(st.root, dir).split(path.sep).length !== 2)
    throw new Error("bad id");
  return dir;
}

function withFile(st, dir, fn) {
  const p = (st.locks.get(dir) || Promise.resolve()).then(fn, fn);
  const tail = p.catch(() => {});
  st.locks.set(dir, tail);
  tail.then(() => {
    if (st.locks.get(dir) === tail) st.locks.delete(dir);
  });
  return p;
}

const readMeta = async (dir) => JSON.parse(await fsp.readFile(file(dir, "meta.json"), "utf8"));

async function writeMeta(st, dir, meta) {
  await atomicWrite(file(dir, "meta.json"), JSON.stringify(meta, null, 1));
  if (!isTrashed(st, dir)) st.metaIndex.set(dir, structuredClone(meta));
}

const updateMeta = (st, dir, change) =>
  withFile(st, dir, async () => {
    const m = await readMeta(dir);
    change(m);
    await writeMeta(st, dir, m);
    return m;
  });

async function readTranscript(dir) {
  try {
    return JSON.parse(await fsp.readFile(file(dir, "transcript.json"), "utf8"));
  } catch {
    return { lines: [] };
  }
}

const writeTranscript = (dir, t) => atomicWrite(file(dir, "transcript.json"), JSON.stringify(t, null, 1));

const updateTranscript = (st, dir, change) =>
  withFile(st, dir, async () => {
    const t = JSON.parse(await fsp.readFile(file(dir, "transcript.json"), "utf8").catch(() => "{}"));
    if ((await change(t)) !== false) await writeTranscript(dir, t);
  });

export function exportMarkdown(meta, lines) {
  const date = new Date(meta.createdAt).toLocaleDateString("sv-SE");
  const head = `# ${meta.title}\n\n課程：${meta.course}\u3000日期：${date}\u3000時長：${hhmmss(meta.duration || 0)}\n\n`;
  const prefix = (l) => `[${hhmmss(l.start)}]${l.star ? " ⭐" : ""} ${l.en}`;
  return {
    transcript: head + lines.map(prefix).join("\n\n") + "\n",
    bilingual: head + lines.map((l) => `${prefix(l)}\n${l.zh || ""}`).join("\n\n") + "\n",
  };
}

async function writeExports(dir) {
  const meta = await readMeta(dir);
  const { lines = [] } = await readTranscript(dir);
  const md = exportMarkdown(meta, lines);
  await fsp.writeFile(file(dir, "transcript.md"), md.transcript);
  await fsp.writeFile(file(dir, "bilingual.md"), md.bilingual);
}

function writeExportsSoon(st, dir) {
  clearTimeout(st.exportTimers.get(dir));
  const run = () => {
    st.exportTimers.delete(dir);
    writeExports(dir).catch((e) => console.error(`[store] ${label(st, dir)} 匯出 .md 失敗：`, e.message));
  };
  st.exportTimers.set(dir, setTimeout(run, 2000));
}

async function mkdirUnique(parent, base) {
  let dir = path.join(parent, base);
  for (let k = 2; ; k++) {
    try {
      await fsp.mkdir(dir);
      return dir;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      dir = path.join(parent, `${base}-${k}`);
    }
  }
}

export const newSessionMeta = ({ course, title }, now) => ({
  title: title || folderStamp(now),
  course: course || "未分類",
  createdAt: now.toISOString(),
  status: "recording",
  duration: 0,
});

async function createSession(st, { course, title }, now = new Date()) {
  const courseDir = path.join(st.root, safeName(course || "未分類"));
  await fsp.mkdir(courseDir, { recursive: true });
  const dir = await mkdirUnique(courseDir, safeName(`${folderStamp(now)} ${title || ""}`));
  const meta = newSessionMeta({ course, title }, now);
  await writeMeta(st, dir, meta);
  return { dir, meta };
}

async function courseDirs(root) {
  return (await readDirents(root)).filter(visibleDir).map((c) => path.join(root, c.name));
}

async function listSessionDirs(st) {
  const out = [];
  for (const courseDir of await courseDirs(st.root))
    for (const s of await readDirents(courseDir)) if (visibleDir(s)) out.push(path.join(courseDir, s.name));
  return out;
}

function cachedIdOf(st, dir) {
  if (!st.idCache.has(dir)) st.idCache.set(dir, idOf(st, dir));
  return st.idCache.get(dir);
}

async function mtimeOf(p) {
  try {
    return (await fsp.stat(p)).mtimeMs;
  } catch {
    return -1;
  }
}

async function listingUnchanged(listing) {
  if (!listing) return false;
  for (const [p, t] of listing.stamps) if ((await mtimeOf(p)) !== t) return false;
  return true;
}

async function cachedSessionDirs(st) {
  if (await listingUnchanged(st.dirListing)) return st.dirListing.dirs;
  const stamps = new Map([[st.root, await mtimeOf(st.root)]]);
  const dirs = await listSessionDirs(st);
  for (const courseDir of await courseDirs(st.root)) stamps.set(courseDir, await mtimeOf(courseDir));
  st.dirListing = { stamps, dirs };
  return dirs;
}

async function readMissingMetas(st, dirs) {
  const present = new Set(dirs);
  for (const dir of st.metaIndex.keys()) if (!present.has(dir)) st.metaIndex.delete(dir);
  const unread = dirs.filter((dir) => !st.metaIndex.has(dir));
  await forEachLimited(unread, 64, async (dir) => {
    try {
      st.metaIndex.set(dir, await readMeta(dir));
    } catch {}
  });
}

async function listSessionMetas(st) {
  const dirs = await cachedSessionDirs(st);
  await readMissingMetas(st, dirs);
  return dirs
    .filter((dir) => st.metaIndex.has(dir))
    .map((dir) => ({ dir, id: cachedIdOf(st, dir), meta: st.metaIndex.get(dir) }));
}

async function listTrash(st) {
  const out = [];
  for (const n of await fsp.readdir(st.trashDir).catch(() => [])) {
    const dir = path.join(st.trashDir, n);
    try {
      out.push({ id: idOf(st, dir), ...(await readMeta(dir)) });
    } catch {}
  }
  return out.sort((a, b) => (b.deletedAt || "").localeCompare(a.deletedAt || ""));
}

async function moveToTrash(st, dir) {
  await fsp.mkdir(st.trashDir, { recursive: true });
  await updateMeta(st, dir, (m) => {
    m.deletedAt = new Date().toISOString();
  });
  await fsp.rename(dir, path.join(st.trashDir, path.basename(dir) + "-" + Date.now()));
}

async function restoreFromTrash(st, dir) {
  const meta = await updateMeta(st, dir, (m) => {
    delete m.deletedAt;
  });
  const courseDir = path.join(st.root, safeName(meta.course));
  await fsp.mkdir(courseDir, { recursive: true });
  await fsp.rename(dir, path.join(courseDir, path.basename(dir).replace(/-\d{13}$/, "")));
}

function freeTarget(courseDir, name) {
  let target = path.join(courseDir, name);
  for (let k = 2; fs.existsSync(target); k++) target = path.join(courseDir, `${name}-${k}`);
  return target;
}

async function moveToCourse(st, dir, course) {
  const name = String(course || "").trim() || "未分類";
  const courseDir = path.join(st.root, safeName(name));
  await updateMeta(st, dir, (m) => {
    m.course = name;
  });
  if (path.dirname(dir) === courseDir) return dir;
  await fsp.mkdir(courseDir, { recursive: true });
  const target = freeTarget(courseDir, path.basename(dir));
  await withFile(st, dir, () => fsp.rename(dir, target));
  st.metaIndex.delete(dir);
  return target;
}

const deleteForever = (dir) => fsp.rm(dir, { recursive: true, force: true });

function storeState(root) {
  return {
    root,
    trashDir: path.join(root, ".trash"),
    locks: new Map(),
    metaIndex: new Map(),
    idCache: new Map(),
    exportTimers: new Map(),
    dirListing: null,
  };
}

export function createSessionStore(root) {
  fs.mkdirSync(root, { recursive: true });
  const st = storeState(root);
  return {
    root,
    file,
    label: (dir) => label(st, dir),
    idOf: (dir) => idOf(st, dir),
    dirOf: (id) => dirOf(st, id),
    withFile: (dir, fn) => withFile(st, dir, fn),
    readMeta,
    writeMeta: (dir, meta) => writeMeta(st, dir, meta),
    updateMeta: (dir, change) => updateMeta(st, dir, change),
    readTranscript,
    writeTranscript,
    updateTranscript: (dir, change) => updateTranscript(st, dir, change),
    writeExports,
    writeExportsSoon: (dir) => writeExportsSoon(st, dir),
    createSession: (opts, now) => createSession(st, opts, now),
    listSessionDirs: () => listSessionDirs(st),
    listSessionMetas: () => listSessionMetas(st),
    forgetMeta: (dir) => st.metaIndex.delete(dir),
    isTrashed: (dir) => isTrashed(st, dir),
    listTrash: () => listTrash(st),
    moveToTrash: (dir) => moveToTrash(st, dir),
    moveToCourse: (dir, course) => moveToCourse(st, dir, course),
    restoreFromTrash: (dir) => restoreFromTrash(st, dir),
    deleteForever,
  };
}
