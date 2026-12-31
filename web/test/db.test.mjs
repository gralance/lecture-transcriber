import test from "node:test";
import assert from "node:assert/strict";
import { metaOf } from "../js/db.js";
import { tagsByRecentUse } from "../js/tag-picker.js";

test("metaOf：首頁清單只存中繼資料，不含逐字稿與錄音段落", () => {
  const s = { id: "a", title: "T", course: "C", lines: [{ en: "x" }], audioParts: [{}], refined: {} };
  assert.deepEqual(metaOf(s), { id: "a", title: "T", course: "C" });
  assert.equal(s.lines.length, 1, "不改動原物件");
});
test("tagsByRecentUse：最近使用的標籤在前、去重、略過空標籤", () => {
  const ss = [
    { course: "A", createdAt: "2026-01-01" },
    { course: "B", createdAt: "2026-03-01" },
    { course: "A", createdAt: "2026-02-01" },
    { course: "" },
  ];
  assert.deepEqual(tagsByRecentUse(ss), ["B", "A"]);
});
