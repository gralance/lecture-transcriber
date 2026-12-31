import fs from "node:fs";
import { refineSession } from "./refine.js";

const RETRY_WHILE_RECORDING_MS = 15000;

export function createRefineQueue({ store, isRecording, afterRefine, refine = refineSession }) {
  const waiting = [];
  const progress = new Map();
  const frozen = new Set();
  let busy = false,
    retryTimer = null;

  async function enqueue(dir, delayMs = 0) {
    if (waiting.includes(dir) || progress.has(dir)) return;
    if (!fs.existsSync(store.file(dir, "audio.m4a"))) return;
    try {
      await store.updateMeta(dir, (m) => {
        m.status = "queued";
        delete m.refineError;
      });
    } catch {
      return;
    }
    progress.set(dir, { pct: 0, phase: "queued" });
    setTimeout(() => {
      waiting.push(dir);
      runNext();
    }, delayMs);
  }
  async function runNext() {
    if (busy || !waiting.length) return;
    if (isRecording()) {
      clearTimeout(retryTimer);
      retryTimer = setTimeout(runNext, RETRY_WHILE_RECORDING_MS);
      return;
    }
    busy = true;
    const dir = waiting.shift(),
      t0 = Date.now();
    frozen.add(dir);
    try {
      const r = await refine(dir, {
        onProgress: (pct, phase) => {
          progress.set(dir, { pct, phase });
          store.forgetMeta(dir);
        },
      });
      await store.writeExports(dir);
      console.log(
        `[refine] ${store.label(dir)}：${r.lines.length} 句，${((Date.now() - t0) / 1000).toFixed(0)} 秒，需重翻 ${r.changed}`,
      );
      frozen.delete(dir);
      await afterRefine(dir);
    } catch (e) {
      console.error(`[refine] ${store.label(dir)} 失敗：`, e.message);
    }
    frozen.delete(dir);
    progress.delete(dir);
    store.forgetMeta(dir);
    busy = false;
    runNext();
  }
  async function resumeAll() {
    for (const dir of await store.listSessionDirs()) {
      try {
        const m = await store.readMeta(dir);
        if (m.status === "queued" || m.status === "refining") enqueue(dir);
      } catch (e) {
        if (e.code !== "ENOENT") console.error(`[refine] 讀取 ${store.label(dir)} 狀態失敗：`, e.message);
      }
    }
  }
  return {
    enqueue,
    resumeAll,
    progressOf: (dir) => progress.get(dir) || null,
    isFrozen: (dir) => frozen.has(dir),
    isRunning: (dir) => !!progress.get(dir)?.phase && progress.get(dir).phase !== "queued",
  };
}
