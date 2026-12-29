import test from "node:test";
import assert from "node:assert/strict";
import { parseByteRange, isInside } from "../lib/http-util.js";

test("Range：一般、開放結尾、尾端 n 位元組", () => {
  assert.deepEqual(parseByteRange("bytes=0-99", 1000), { start: 0, end: 99 });
  assert.deepEqual(parseByteRange("bytes=500-", 1000), { start: 500, end: 999 });
  assert.deepEqual(parseByteRange("bytes=-100", 1000), { start: 900, end: 999 });
});
test("Range：超出檔尾會截到檔尾；起點超出 → invalid（416）", () => {
  assert.deepEqual(parseByteRange("bytes=900-5000", 1000), { start: 900, end: 999 });
  assert.deepEqual(parseByteRange("bytes=1000-", 1000), { invalid: true });
  assert.deepEqual(parseByteRange("bytes=50-10", 1000), { invalid: true });
  assert.deepEqual(parseByteRange("bytes=0-", 0), { invalid: true });
});
test("Range：沒有或看不懂 → null（回整個檔）", () => {
  assert.equal(parseByteRange(undefined, 10), null);
  assert.equal(parseByteRange("bytes=-", 10), null);
  assert.equal(parseByteRange("bytes=0-1,5-6", 10), null);
});
test("isInside：擋掉同名前綴與上層路徑", () => {
  assert.equal(isInside("/a/public", "/a/public/x.html"), true);
  assert.equal(isInside("/a/public", "/a/public-secret/x"), false);
  assert.equal(isInside("/a/public", "/a/public/../server.js"), false);
  assert.equal(isInside("/a/public", "/a/public"), false);
});
