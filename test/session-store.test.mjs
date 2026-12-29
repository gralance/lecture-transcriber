import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionStore } from "../lib/session-store.js";

const tmpRoot = () => fs.mkdtempSync(path.join(os.tmpdir(), "lt-store-"));

test("id ↔ 資料夾；只接受兩層（課程/課堂、.trash/課堂）", async () => {
  const store = createSessionStore(tmpRoot());
  const { dir } = await store.createSession({ course: "CS/101", title: "Intro" }, new Date(2026, 0, 2, 9, 5));
  assert.equal(path.basename(path.dirname(dir)), "CS-101");
  assert.equal(path.basename(dir), "2026-01-02 0905 Intro");
  assert.equal(store.dirOf(store.idOf(dir)), dir);
  const enc = (s) => Buffer.from(s).toString("base64url");
  assert.throws(() => store.dirOf(enc("CS-101")), /bad id/);
  assert.throws(() => store.dirOf(enc("../etc/x")), /bad id/);
  assert.throws(() => store.dirOf(enc("a/b/c")), /bad id/);
});

test("withFile：同一資料夾的讀改寫依序進行，不會互相覆蓋", async () => {
  const store = createSessionStore(tmpRoot());
  const { dir } = await store.createSession({ course: "C", title: "T" });
  await store.writeTranscript(dir, { lines: [] });
  await Promise.all(Array.from({ length: 20 }, (_, i) => store.updateTranscript(dir, async (t) => {
    await new Promise((r) => setTimeout(r, Math.random() * 5));
    t.lines.push({ i, en: "x" + i });
  })));
  assert.equal((await store.readTranscript(dir)).lines.length, 20);
});

test("垃圾桶：移入、列出、還原", async () => {
  const store = createSessionStore(tmpRoot());
  const { dir } = await store.createSession({ course: "C", title: "T" });
  await store.moveToTrash(dir);
  const [item] = await store.listTrash();
  assert.ok(item.deletedAt);
  const trashed = store.dirOf(item.id);
  assert.equal(store.isTrashed(trashed), true);
  await store.restoreFromTrash(trashed);
  assert.equal(fs.existsSync(dir), true);
  assert.equal((await store.readMeta(dir)).deletedAt, undefined);
});
