// 課堂資料夾：<ROOT>/<課程>/<日期 名稱>/{meta.json, transcript.json, audio.pcm|audio.m4a, transcript.md, bilingual.md, notes.md}
// 刪除的課堂移到 <ROOT>/.trash/<名稱>-<時間戳>/
// 這裡集中所有「讀寫課堂檔案」的細節：id ↔ 路徑、原子寫入、同一資料夾的讀改寫依序進行、自動匯出的 .md
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { isInside } from "./http-util.js";

/** 原子寫入；課堂資料夾若已被刪除（例如刪除課堂時背景翻譯還在寫），安靜略過而不是讓整個伺服器崩潰 */
export async function atomicWrite(file, data) {
  try { await fsp.writeFile(file + ".tmp", data); await fsp.rename(file + ".tmp", file); }
  catch (e) { if (e.code === "ENOENT") return; throw e; }
}

/** 資料夾名稱用：去掉檔名不允許的字元 */
export const safeName = (s) => String(s || "").replace(/[\/\\:*?"<>|]/g, "-").trim().slice(0, 80) || "未命名";

const hhmmss = (s) => { s = Math.floor(s); return [s / 3600, (s % 3600) / 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, "0")).join(":"); };
const pad2 = (n) => String(n).padStart(2, "0");
const folderStamp = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}${pad2(d.getMinutes())}`;

export function createSessionStore(root) {
  fs.mkdirSync(root, { recursive: true });
  const trashDir = path.join(root, ".trash");
  const locks = new Map(); // dir -> Promise（同一資料夾的讀改寫依序進行）

  const file = (dir, name) => path.join(dir, name);
  /** 給 log 用的短名稱：「課程/課堂」 */
  const label = (dir) => path.relative(root, dir);
  /** 瀏覽器看到的 id = 相對路徑的 base64url */
  const idOf = (dir) => Buffer.from(path.relative(root, dir)).toString("base64url");
  /** id → 資料夾；只接受「課程/課堂」或「.trash/課堂」兩層，不能指到課程資料夾本身或更外面 */
  function dirOf(id) {
    const dir = path.resolve(root, Buffer.from(String(id), "base64url").toString());
    if (!isInside(root, dir) || path.relative(root, dir).split(path.sep).length !== 2) throw new Error("bad id");
    return dir;
  }
  function withFile(dir, fn) {
    const p = (locks.get(dir) || Promise.resolve()).then(fn, fn);
    const tail = p.catch(() => {});
    locks.set(dir, tail);
    tail.then(() => { if (locks.get(dir) === tail) locks.delete(dir); }); // 不留下每堂課一個的舊 Promise
    return p;
  }

  const readMeta = async (dir) => JSON.parse(await fsp.readFile(file(dir, "meta.json"), "utf8"));
  const writeMeta = (dir, meta) => atomicWrite(file(dir, "meta.json"), JSON.stringify(meta, null, 1));
  /** 讀改寫 meta.json（與其他寫入依序進行） */
  const updateMeta = (dir, change) => withFile(dir, async () => { const m = await readMeta(dir); change(m); await writeMeta(dir, m); return m; });

  async function readTranscript(dir) {
    try { return JSON.parse(await fsp.readFile(file(dir, "transcript.json"), "utf8")); } catch { return { lines: [] }; }
  }
  const writeTranscript = (dir, t) => atomicWrite(file(dir, "transcript.json"), JSON.stringify(t, null, 1));
  /** 讀改寫 transcript.json；change 回傳 false 表示不用寫回 */
  const updateTranscript = (dir, change) => withFile(dir, async () => {
    const t = JSON.parse(await fsp.readFile(file(dir, "transcript.json"), "utf8").catch(() => "{}"));
    if ((await change(t)) !== false) await writeTranscript(dir, t);
  });

  /** 課堂資料夾裡隨時保持最新的 transcript.md / bilingual.md（方便直接用 Finder 開） */
  async function writeExports(dir) {
    const meta = await readMeta(dir);
    const { lines = [] } = await readTranscript(dir);
    const head = `# ${meta.title}\n\n課程：${meta.course}　日期：${new Date(meta.createdAt).toLocaleDateString("sv-SE")}　時長：${hhmmss(meta.duration || 0)}\n\n`;
    const prefix = (l) => `[${hhmmss(l.start)}]${l.star ? " ⭐" : ""} ${l.en}`;
    await fsp.writeFile(file(dir, "transcript.md"), head + lines.map(prefix).join("\n\n") + "\n");
    await fsp.writeFile(file(dir, "bilingual.md"), head + lines.map((l) => `${prefix(l)}\n${l.zh || ""}`).join("\n\n") + "\n");
  }
  const exportTimers = new Map();
  /** 2 秒內多次變動只重寫一次 .md */
  function writeExportsSoon(dir) {
    clearTimeout(exportTimers.get(dir));
    exportTimers.set(dir, setTimeout(() => { exportTimers.delete(dir); writeExports(dir).catch(() => {}); }, 2000));
  }

  async function createSession({ course, title }, now = new Date()) {
    const stamp = folderStamp(now);
    const dir = path.join(root, safeName(course || "未分類"), safeName(`${stamp} ${title || ""}`));
    await fsp.mkdir(dir, { recursive: true });
    const meta = { title: title || stamp, course: course || "未分類", createdAt: now.toISOString(), status: "recording", duration: 0 };
    await writeMeta(dir, meta);
    return { dir, meta };
  }
  /** 所有課堂資料夾（不含垃圾桶） */
  async function listSessionDirs() {
    const out = [];
    for (const course of await fsp.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!course.isDirectory() || course.name.startsWith(".")) continue;
      for (const s of await fsp.readdir(path.join(root, course.name), { withFileTypes: true }).catch(() => []))
        if (s.isDirectory() && !s.name.startsWith(".")) out.push(path.join(root, course.name, s.name));
    }
    return out;
  }
  const isTrashed = (dir) => isInside(trashDir, dir);
  async function listTrash() {
    const out = [];
    for (const n of await fsp.readdir(trashDir).catch(() => [])) {
      const dir = path.join(trashDir, n);
      try { out.push({ id: idOf(dir), ...(await readMeta(dir)) }); } catch {}
    }
    return out.sort((a, b) => (b.deletedAt || "").localeCompare(a.deletedAt || ""));
  }
  async function moveToTrash(dir) {
    await fsp.mkdir(trashDir, { recursive: true });
    await updateMeta(dir, (m) => { m.deletedAt = new Date().toISOString(); });
    await fsp.rename(dir, path.join(trashDir, path.basename(dir) + "-" + Date.now()));
  }
  async function restoreFromTrash(dir) {
    const meta = await updateMeta(dir, (m) => { delete m.deletedAt; });
    const courseDir = path.join(root, safeName(meta.course));
    await fsp.mkdir(courseDir, { recursive: true });
    await fsp.rename(dir, path.join(courseDir, path.basename(dir).replace(/-\d{13}$/, "")));
  }
  const deleteForever = (dir) => fsp.rm(dir, { recursive: true, force: true });

  return {
    root, file, label, idOf, dirOf, withFile,
    readMeta, writeMeta, updateMeta, readTranscript, writeTranscript, updateTranscript,
    writeExports, writeExportsSoon, createSession, listSessionDirs,
    isTrashed, listTrash, moveToTrash, restoreFromTrash, deleteForever,
  };
}
