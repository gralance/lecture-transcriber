// lib/ 與 web/js/ 各有一份相同的純邏輯模組（web 版是靜態網站，不能從上層資料夾 import）。
// 改其中一份時一定要同步另一份：這個測試確保兩份完全相同。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const SHARED = ["lang.js", "live-zh.js"];
for (const name of SHARED) {
  test(`lib/${name} 與 web/js/${name} 完全相同`, () => {
    const a = fs.readFileSync(new URL(`../lib/${name}`, import.meta.url), "utf8");
    const b = fs.readFileSync(new URL(`../web/js/${name}`, import.meta.url), "utf8");
    assert.equal(b, a, `請把 lib/${name} 複製到 web/js/${name}（或反過來）`);
  });
}

// 三份相同的表格排序模組、兩份相同的虛擬捲動表格
const COPIES = [
  ["lib/table-sort.js", "public/table-sort.js", "web/js/table-sort.js"],
  ["public/virtual-table.js", "web/js/virtual-table.js"],
  ["public/tag-picker.js", "web/js/tag-picker.js"],
  ["public/i18n.js", "web/js/i18n.js"],
];
for (const [first, ...others] of COPIES) {
  for (const other of others) {
    test(`${first} 與 ${other} 完全相同`, () => {
      const a = fs.readFileSync(new URL(`../${first}`, import.meta.url), "utf8");
      const b = fs.readFileSync(new URL(`../${other}`, import.meta.url), "utf8");
      assert.equal(b, a, `請把 ${first} 複製到 ${other}`);
    });
  }
}
