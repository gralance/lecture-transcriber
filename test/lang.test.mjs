import test from "node:test";
import assert from "node:assert/strict";
import { isMostlyChinese, joinWords, startsCJK } from "../lib/lang.js";

test("isMostlyChinese", () => {
  assert.equal(isMostlyChinese("So today we talk about entropy."), false);
  assert.equal(isMostlyChinese("我們今天來談熵。"), true);
  assert.equal(isMostlyChinese("我们今天来谈 entropy 这个概念"), true, "Chinese with an English term");
  assert.equal(isMostlyChinese("The symbol 熵 means entropy in Chinese."), false, "one Han char in English");
  assert.equal(isMostlyChinese("Bonjour à tous, aujourd'hui"), false, "other languages are not Chinese");
  assert.equal(isMostlyChinese(""), false);
  assert.equal(isMostlyChinese("好"), false, "too short to decide");
});

test("joinWords: spaces for English, none between CJK", () => {
  assert.equal(joinWords(["Hello", "world", "."]), "Hello world.");
  assert.equal(joinWords(["我們", "今天", "談", "熵", "。"]), "我們今天談熵。");
  assert.equal(
    joinWords(["我們", "談", "entropy", "這個", "概念", "，", "OK"]),
    "我們談 entropy 這個概念，OK",
  );
  assert.equal(startsCJK("  熵"), true);
  assert.equal(startsCJK("a"), false);
});
