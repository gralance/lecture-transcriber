import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRefineQueue, isRunningPhase } from "../lib/refine-queue.js";

function fakeStore(root, metas) {
  return {
    file: (dir, name) => path.join(dir, name),
    label: (dir) => path.basename(dir),
    updateMeta: async (dir, fn) => fn((metas[dir] ??= {})),
    readMeta: async (dir) => metas[dir],
    listSessionDirs: async () => Object.keys(metas),
    forgetMeta: () => {},
    writeExports: async () => {},
  };
}

const sessionDir = (root, name, withAudio = true) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  if (withAudio) fs.writeFileSync(path.join(dir, "audio.m4a"), "");
  return dir;
};

const until = async (cond) => {
  for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
};

test("enqueue runs refine once, reports progress, then afterRefine; skips sessions without audio", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rq-"));
  const a = sessionDir(root, "a"),
    b = sessionDir(root, "b", false);
  const metas = { [a]: { status: "done" }, [b]: { status: "done" } };
  const seen = [],
    after = [];
  let release;
  const q = createRefineQueue({
    store: fakeStore(root, metas),
    isRecording: () => false,
    afterRefine: async (dir) => after.push(dir),
    refine: async (dir, { onProgress }) => {
      seen.push(dir);
      onProgress(40, "transcribe");
      await new Promise((r) => (release = r));
      return { lines: [1, 2], changed: 1 };
    },
  });
  await q.enqueue(a);
  await q.enqueue(a);
  await q.enqueue(b);
  assert.equal(metas[a].status, "queued");
  assert.equal(metas[b].status, "done");
  await until(() => seen.length);
  assert.deepEqual(q.progressOf(a), { pct: 40, phase: "transcribe" });
  assert.equal(q.isRunning(a), true);
  assert.equal(q.isFrozen(a), true);
  release();
  await until(() => after.length);
  await until(() => !q.progressOf(a));
  assert.deepEqual(seen, [a]);
  assert.deepEqual(after, [a]);
  assert.equal(q.isFrozen(a), false);
  assert.equal(q.progressOf(a), null);
});

test("resumeAll re-queues queued/refining sessions; refine errors don't stop the queue", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rq-"));
  const [x, y, z] = ["x", "y", "z"].map((n) => sessionDir(root, n));
  const metas = { [x]: { status: "queued" }, [y]: { status: "refining" }, [z]: { status: "done" } };
  const seen = [];
  const q = createRefineQueue({
    store: fakeStore(root, metas),
    isRecording: () => false,
    afterRefine: async () => {},
    refine: async (dir) => {
      seen.push(dir);
      if (dir === x) throw new Error("boom");
      return { lines: [], changed: 0 };
    },
  });
  const err = console.error;
  console.error = () => {};
  try {
    await q.resumeAll();
    await until(() => seen.length === 2 && !q.progressOf(y));
  } finally {
    console.error = err;
  }
  assert.deepEqual(seen.sort(), [x, y].sort());
});

test("isRunningPhase", () => {
  assert.equal(isRunningPhase(null), false);
  assert.equal(isRunningPhase({ phase: "queued" }), false);
  assert.equal(isRunningPhase({ phase: "align" }), true);
});
