import test from "node:test";
import assert from "node:assert/strict";
import { exportSession, MISSING_ZH } from "../js/export.js";

const S = {
  title: "Week 1",
  course: "PHYS",
  createdAt: "2026-09-01T10:00:00Z",
  lines: [
    { en: "Hello class.", zh: "同學好。", start: 1.2, end: 2.5, star: true },
    { en: "Today entropy.", start: 65, end: 67 },
  ],
};
test("txt default english only", () => {
  const r = exportSession(S, "txt");
  assert.match(r.data, /\[00:01\] ★ Hello class\./);
  assert.doesNotMatch(r.data, /同學/);
  assert.equal(r.missingZh, 0);
  assert.equal(r.filename, "PHYS - Week 1（英文）.txt");
});
test("zh only marks missing", () => {
  const r = exportSession(S, "md", { lang: "zh", timestamps: false });
  assert.ok(r.data.includes("⭐ 同學好。"));
  assert.ok(r.data.includes(MISSING_ZH));
  assert.equal(r.missingZh, 1);
});
test("bilingual srt/vtt", () => {
  const s = exportSession(S, "srt", { lang: "both" });
  assert.ok(s.data.startsWith("1\n00:00:01,200 --> 00:00:02,500\nHello class.\n同學好。\n"));
  const v = exportSession(S, "vtt", { lang: "both" });
  assert.ok(v.data.includes("00:01:05.000 --> 00:01:07.000"));
});
test("starred only + pdf html escapes", () => {
  const r = exportSession({ ...S, title: "A<b>" }, "pdf", { starredOnly: true });
  assert.ok(r.data.includes("A&lt;b&gt;"));
  assert.ok(!r.data.includes("Today entropy"));
  assert.ok(r.filename.includes("·重點"));
});
test("Chinese-source lines (auto language) appear once as the original in every mode", () => {
  const Z = {
    title: "W",
    lines: [
      { en: "我們來談熵。", zh: "我們來談熵。", lang: "zh", start: 0, end: 1 },
      { en: "Hi.", zh: "嗨。", start: 2, end: 3 },
    ],
  };
  for (const lang of ["en", "zh", "both"]) {
    const d = exportSession(Z, "txt", { lang, timestamps: false }).data;
    assert.equal(d.split("我們來談熵。").length - 1, 1, lang);
  }
  assert.match(exportSession(Z, "txt", { lang: "en" }).data, /Hi\./);
});
