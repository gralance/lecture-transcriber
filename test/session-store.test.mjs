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
  await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      store.updateTranscript(dir, async (t) => {
        await new Promise((r) => setTimeout(r, Math.random() * 5));
        t.lines.push({ i, en: "x" + i });
      }),
    ),
  );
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

test("listSessionMetas：快取 meta、寫入時更新、資料夾消失時移除", async () => {
  const store = createSessionStore(tmpRoot());
  const { dir } = await store.createSession({ course: "C", title: "A" });
  await store.createSession({ course: "D", title: "B" }, new Date(2026, 0, 1));
  assert.equal((await store.listSessionMetas()).length, 2);
  await store.updateMeta(dir, (m) => {
    m.title = "A2";
  });
  assert.ok((await store.listSessionMetas()).some((x) => x.meta.title === "A2"));
  await store.moveToTrash(dir);
  assert.equal((await store.listSessionMetas()).length, 1);
});

test("moveToCourse：搬到新課程資料夾並更新 meta.course；同名時加後綴", async () => {
  const store = createSessionStore(tmpRoot());
  const at = new Date(2026, 0, 2, 9, 5);
  const { dir: a } = await store.createSession({ course: "C", title: "T" }, at);
  await store.createSession({ course: "D", title: "T" }, at);
  const moved = await store.moveToCourse(a, "D");
  assert.equal(path.basename(path.dirname(moved)), "D");
  assert.equal(path.basename(moved), "2026-01-02 0905 T-2");
  assert.equal((await store.readMeta(moved)).course, "D");
  assert.ok(!fs.existsSync(a));
  const metas = await store.listSessionMetas();
  assert.deepEqual(metas.map((x) => x.meta.course).sort(), ["D", "D"]);
});

test("createSession：同一分鐘同標題開兩堂課，不共用資料夾", async () => {
  const store = createSessionStore(tmpRoot());
  const now = new Date(2026, 0, 2, 9, 5);
  const a = await store.createSession({ course: "C", title: "T" }, now);
  const b = await store.createSession({ course: "C", title: "T" }, now);
  assert.notEqual(a.dir, b.dir);
  assert.match(b.dir, /-2$/);
});
