import test from "node:test";
import assert from "node:assert/strict";
import { sortRows, nextSort } from "../lib/table-sort.js";
import { pageOfSessions } from "../lib/routes.js";

const title = { key: "title", type: "text" };
const dur = { key: "duration", type: "number" };

test("文字：中文用 zh-Hant-TW 排序、數字自然排序、不分大小寫", () => {
  const rows = ["第 10 週", "第 2 週", "beta", "Alpha"].map((t) => ({ title: t }));
  assert.deepEqual(
    sortRows(rows, title).map((r) => r.title),
    ["第 2 週", "第 10 週", "Alpha", "beta"],
  );
});
test("數字遞減；空值不論方向都在最後；穩定排序", () => {
  const rows = [{ id: 1, duration: 60 }, { id: 2 }, { id: 3, duration: 600 }, { id: 4, duration: 60 }];
  assert.deepEqual(
    sortRows(rows, dur, "desc").map((r) => r.id),
    [3, 1, 4, 2],
  );
  assert.deepEqual(
    sortRows(rows, dur, "asc").map((r) => r.id),
    [1, 4, 3, 2],
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    [1, 2, 3, 4],
    "不改動原陣列",
  );
});
test("nextSort：同一欄反向；新欄位文字遞增、數字遞減", () => {
  assert.deepEqual(nextSort({ key: "title", order: "asc" }, title), { key: "title", order: "desc" });
  assert.deepEqual(nextSort({ key: "title", order: "asc" }, dur), { key: "duration", order: "desc" });
});
test("pageOfSessions：沒參數回 null；有參數時排序並分頁", () => {
  const ss = Array.from({ length: 30 }, (_, i) => ({
    title: "t" + i,
    duration: i,
    createdAt: new Date(2026, 0, 1 + i).toISOString(),
  }));
  assert.equal(pageOfSessions(ss, new URLSearchParams("")), null);
  const p = pageOfSessions(ss, new URLSearchParams("sort=duration&order=asc&offset=5&limit=3"));
  assert.equal(p.total, 30);
  assert.deepEqual(
    p.items.map((s) => s.duration),
    [5, 6, 7],
  );
  assert.equal(pageOfSessions(ss, new URLSearchParams("limit=1")).items[0].duration, 29, "預設日期新的在前");
});
