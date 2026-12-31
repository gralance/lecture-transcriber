import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { STRINGS, LANGS, t, setLang, fmtDate, serverMsg } from "../public/i18n.js";

const ROOT = new URL("../", import.meta.url);
const FILES = [
  ...["public", "web", "web/js"].flatMap((d) =>
    fs
      .readdirSync(new URL(d, ROOT))
      .filter((f) => /\.(html|js)$/.test(f))
      .filter((f) => f !== "i18n.js")
      .map((f) => `${d}/${f}`),
  ),
];

test("只有繁中與英文，兩個表的 key 相同且沒有空字串", () => {
  assert.deepEqual(LANGS, ["zh-Hant", "en"]);
  assert.deepEqual(Object.keys(STRINGS), LANGS);
  const zh = Object.keys(STRINGS["zh-Hant"]).sort(),
    en = Object.keys(STRINGS.en).sort();
  assert.deepEqual(
    en.filter((k) => !zh.includes(k)),
    [],
    "en 有、zh-Hant 沒有",
  );
  assert.deepEqual(
    zh.filter((k) => !en.includes(k)),
    [],
    "zh-Hant 有、en 沒有",
  );
  for (const l of LANGS)
    for (const [k, v] of Object.entries(STRINGS[l]))
      assert.ok(typeof v === "string" && v.length, `${l} ${k}`);
});

test("HTML / JS 用到的每個 key 都在字串表裡", () => {
  const used = new Set();
  for (const f of FILES) {
    const src = fs.readFileSync(new URL(f, ROOT), "utf8");
    for (const m of src.matchAll(/data-i18n(?:-html|-title|-placeholder|-aria)?="([^"]+)"/g))
      used.add(`${f}: ${m[1]}`);
    for (const m of src.matchAll(/\bt\(\s*["']([\w.]*\w)["']/g)) used.add(`${f}: ${m[1]}`);
    for (const m of src.matchAll(/\?\s*["']([a-z]+\.[\w.]+)["']\s*:\s*["']([a-z]+\.[\w.]+)["']/g)) {
      used.add(`${f}: ${m[1]}`);
      used.add(`${f}: ${m[2]}`);
    }
  }
  assert.ok(used.size > 100, "應該掃到很多 key");
  const missing = [...used].filter((u) => !(u.split(": ")[1] in STRINGS["zh-Hant"]));
  assert.deepEqual(missing, []);
});

test("t() 參數、日期格式、伺服器訊息對應", () => {
  setLang("zh-Hant");
  assert.equal(t("session.translatingLeft", { n: 3 }), "翻譯中…（剩 3 句）");
  assert.equal(fmtDate("2026-03-05T14:07:00"), "2026/3/5 14:07");
  assert.equal(serverMsg("沒有音檔"), "沒有音檔");
  setLang("en");
  assert.equal(t("session.translatingLeft", { n: 3 }), "Translating… (3 left)");
  assert.equal(
    serverMsg("找不到本地模型 a.gguf，暫時改用 gpt-6-luna"),
    "Local model a.gguf not found; using gpt-6-luna for now",
  );
  assert.equal(serverMsg("結束時發生錯誤：boom"), "Error while stopping: boom");
  assert.equal(serverMsg("unknown"), "unknown");
  assert.equal(t("no.such.key"), "no.such.key");
  setLang("zh-Hant");
});
