import fs from "node:fs";
import { refineSession } from "./refine.js";

const RETRY_WHILE_RECORDING_MS = 15000;

async function markQueued(store, dir) {
  try {
    await store.updateMeta(dir, (m) => {
      m.status = "queued";
      delete m.refineError;
    });
    return true;
  } catch {
    return false;
  }
}

async function enqueue(q, dir, delayMs = 0) {
  if (q.waiting.includes(dir) || q.progress.has(dir)) return;
  if (!fs.existsSync(q.store.file(dir, "audio.m4a"))) return;
  if (!(await markQueued(q.store, dir))) return;
  q.progress.set(dir, { pct: 0, phase: "queued" });
  setTimeout(() => {
    q.waiting.push(dir);
    runNext(q);
  }, delayMs);
}

async function refineOne(q, dir) {
  const t0 = Date.now();
  const onProgress = (pct, phase) => {
    q.progress.set(dir, { pct, phase });
    q.store.forgetMeta(dir);
  };
  try {
    const r = await q.refine(dir, { onProgress });
    await q.store.writeExports(dir);
    const secs = ((Date.now() - t0) / 1000).toFixed(0);
    console.log(`[refine] ${q.store.label(dir)}：${r.lines.length} 句，${secs} 秒，需重翻 ${r.changed}`);
    q.frozen.delete(dir);
    await q.afterRefine(dir);
  } catch (e) {
    console.error(`[refine] ${q.store.label(dir)} 失敗：`, e.message);
  }
}

async function runNext(q) {
  if (q.busy || !q.waiting.length) return;
  if (q.isRecording()) {
    clearTimeout(q.retryTimer);
    q.retryTimer = setTimeout(() => runNext(q), RETRY_WHILE_RECORDING_MS);
    return;
  }
  q.busy = true;
  const dir = q.waiting.shift();
  q.frozen.add(dir);
  await refineOne(q, dir);
  q.frozen.delete(dir);
  q.progress.delete(dir);
  q.store.forgetMeta(dir);
  q.busy = false;
  runNext(q);
}

const needsRefine = (m) => m.status === "queued" || m.status === "refining";

async function resumeAll(q) {
  for (const dir of await q.store.listSessionDirs()) {
    try {
      if (needsRefine(await q.store.readMeta(dir))) enqueue(q, dir);
    } catch (e) {
      if (e.code !== "ENOENT") console.error(`[refine] 讀取 ${q.store.label(dir)} 狀態失敗：`, e.message);
    }
  }
}

export const isRunningPhase = (p) => !!p?.phase && p.phase !== "queued";

export function createRefineQueue({ store, isRecording, afterRefine, refine = refineSession }) {
  const q = { store, isRecording, afterRefine, refine, waiting: [], progress: new Map(), frozen: new Set() };
  Object.assign(q, { busy: false, retryTimer: null });
  return {
    enqueue: (dir, delayMs) => enqueue(q, dir, delayMs),
    resumeAll: () => resumeAll(q),
    progressOf: (dir) => q.progress.get(dir) || null,
    isFrozen: (dir) => q.frozen.has(dir),
    isRunning: (dir) => isRunningPhase(q.progress.get(dir)),
  };
}
