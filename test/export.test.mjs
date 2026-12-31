import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportSession, MISSING_ZH } from "../lib/export.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "exp-"));
fs.writeFileSync(
  path.join(dir, "meta.json"),
  JSON.stringify({ title: "Week 1", course: "BIO", createdAt: "2026-09-01T10:00:00Z" }),
);
fs.writeFileSync(
  path.join(dir, "transcript.json"),
  JSON.stringify({
    lines: [
      { i: 0, start: 1, end: 3, en: "Hello class.", zh: "大家好。" },
      { i: 1, start: 65, end: 68, en: "Cells divide.", star: true },
    ],
  }),
);

test("預設只有英文、含時間戳、檔名標示（英文）", async () => {
  const e = await exportSession(dir, "txt", {});
  assert.equal(e.filename, "BIO - Week 1（英文）.txt");
  assert.match(e.data, /\[00:01\] Hello class\./);
  assert.match(e.data, /\[01:05\] ★ Cells divide\./);
  assert.doesNotMatch(e.data, /大家好/);
});
test("只有中文：缺的句子標示未翻譯", async () => {
  const e = await exportSession(dir, "md", { lang: "zh", timestamps: false });
  assert.match(e.data, /^大家好。$/m);
  assert.ok(e.data.includes(MISSING_ZH));
  assert.doesNotMatch(e.data, /Hello|\[00/);
  assert.equal(e.missingZh, 1);
});
test("中英對照 + 只匯出重點", async () => {
  const e = await exportSession(dir, "srt", { lang: "both", starredOnly: true });
  assert.equal(e.filename, "BIO - Week 1（中英對照·重點）.srt");
  assert.equal(e.data, `1\n00:01:05,000 --> 00:01:08,000\nCells divide.\n${MISSING_ZH}\n`);
});
test("VTT 英文、PDF 列印頁", async () => {
  assert.equal(
    (await exportSession(dir, "vtt", { lang: "en" })).data,
    "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello class.\n\n00:01:05.000 --> 00:01:08.000\nCells divide.\n",
  );
  const h = await exportSession(dir, "pdf", { lang: "both" });
  assert.match(h.mime, /text\/html/);
  assert.match(h.data, /print\(\)/);
  assert.match(h.data, /大家好/);
});
test("舊格式相容：bilingual-md 與無 opts 的 srt", async () => {
  const b = await exportSession(dir, "bilingual-md");
  assert.equal(b.filename, "BIO - Week 1.zh-en.md");
  assert.match(b.data, /> 大家好。/);
  assert.match((await exportSession(dir, "srt")).data, /Hello class\.\n大家好。/);
});

test("原文是中文的句子（lang:zh）在各語言選項都只出現一次", async () => {
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "exp-"));
  fs.writeFileSync(path.join(d2, "meta.json"), "{}");
  fs.writeFileSync(
    path.join(d2, "transcript.json"),
    JSON.stringify({
      lines: [{ i: 0, start: 0, end: 1, en: "我們來談熵。", zh: "我們來談熵。", lang: "zh" }],
    }),
  );
  for (const lang of ["en", "zh", "both"]) {
    const e = await exportSession(d2, "txt", { lang, timestamps: false });
    assert.equal(String(e.data).split("我們來談熵。").length - 1, 1, lang);
  }
});
