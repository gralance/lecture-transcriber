import test from "node:test";
import assert from "node:assert/strict";
import { agreedPrefixLength, dropConfirmed, looksLooped, lineText, wordKey } from "../lib/live-session.js";
import { wordsFromVerboseJson, audioCtxFor } from "../lib/whisper-server.js";

const W = (s, t0 = 0) =>
  s.split(" ").map((text, k) => ({ text, start: t0 + k * 0.3, end: t0 + k * 0.3 + 0.25 }));

test("wordKey 忽略大小寫與標點，但保留中文", () => {
  assert.equal(wordKey({ text: "Hello," }), "hello");
  assert.equal(wordKey({ text: "雜湊。" }), "雜湊");
});
test("LocalAgreement：兩輪的共同字首", () => {
  assert.equal(agreedPrefixLength(W("we talk about hash"), W("we talk about cats")), 3);
  assert.equal(agreedPrefixLength(W("We, talk"), W("we talk.")), 2);
  assert.equal(agreedPrefixLength(W("a b"), []), 0);
});
test("dropConfirmed：用最後兩個詞對齊，去掉已確認的部分", () => {
  const confirmed = W("today we talk");
  assert.deepEqual(
    dropConfirmed(W("today we talk about hash"), confirmed, 1).map((w) => w.text),
    ["about", "hash"],
  );
  const words = W("x y z w");
  assert.deepEqual(
    dropConfirmed(words, confirmed, words[2].start + 0.1).map((w) => w.text),
    ["z", "w"],
  );
  assert.equal(dropConfirmed(words, [], 0), words);
});
test("looksLooped 抓得到重複 3 次的片段", () => {
  assert.equal(looksLooped(W("thank you so much thank you so much thank you so much")), true);
  assert.equal(looksLooped(W("a normal sentence about hash tables")), false);
});
test("lineText：句首大寫、去掉相鄰重複詞", () => {
  assert.equal(lineText(W("the the hash table.")), "The hash table.");
});
test("whisper verbose_json：沒空格的 token 併到前一詞；中文字各自成詞；靜音幻覺段落略過", () => {
  const j = {
    segments: [
      {
        text: " Hash tables",
        no_speech_prob: 0.1,
        words: [
          { word: " Hash", start: 0, end: 0.3 },
          { word: " tab", start: 0.3, end: 0.5 },
          { word: "les", start: 0.5, end: 0.7 },
          { word: "[_BEG_]", start: 0, end: 0 },
        ],
      },
      {
        text: "雜湊",
        no_speech_prob: 0.1,
        words: [
          { word: " 雜", start: 1, end: 1.1 },
          { word: "湊", start: 1.1, end: 1.2 },
        ],
      },
      { text: " Thank you.", no_speech_prob: 0.95, words: [{ word: " Thank", start: 2, end: 2.2 }] },
    ],
  };
  assert.deepEqual(
    wordsFromVerboseJson(j).map((w) => w.text),
    ["Hash", "tables", "雜", "湊"],
  );
});
test("audio_ctx：下限 512、上限 1500、64 的倍數", () => {
  assert.equal(audioCtxFor(16000), 512);
  assert.equal(audioCtxFor(16000 * 60), 1500);
  assert.equal(audioCtxFor(16000 * 10) % 64, 0);
});
