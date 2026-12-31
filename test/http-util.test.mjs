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

import { Readable } from "node:stream";
import { isSameOriginLocal, readJsonBody } from "../lib/http-util.js";

test("isSameOriginLocal：擋跨站與 DNS rebinding", () => {
  assert.equal(isSameOriginLocal({ host: "localhost:5317" }), true);
  assert.equal(isSameOriginLocal({ host: "127.0.0.1:5317", origin: "http://127.0.0.1:5317" }), true);
  assert.equal(isSameOriginLocal({ host: "localhost:5317", origin: "https://evil.example" }), false);
  assert.equal(isSameOriginLocal({ host: "evil.example:5317" }), false);
  assert.equal(isSameOriginLocal({ host: "localhost:5317", origin: "null" }), false);
  assert.equal(isSameOriginLocal({ host: "localhost:5317", origin: "http://localhost:9999" }), false);
});

test("readJsonBody：大小上限、壞 JSON、非物件", async () => {
  const req = (s) => Readable.from([Buffer.from(s)]);
  assert.deepEqual(await readJsonBody(req('{"a":1}')), { a: 1 });
  assert.deepEqual(await readJsonBody(req("")), {});
  await assert.rejects(readJsonBody(req("{bad")), { status: 400 });
  await assert.rejects(readJsonBody(req("[1]")), { status: 400 });
  await assert.rejects(readJsonBody(req("x".repeat(100)), 10), { status: 413 });
});

import { validateSessionPatch } from "../lib/routes.js";
test("validateSessionPatch：lines / title / course 型別", () => {
  validateSessionPatch({ lines: [{ en: "hi" }], title: "x" });
  assert.throws(() => validateSessionPatch({ lines: "nope" }), { status: 400 });
  assert.throws(() => validateSessionPatch({ lines: [null] }), { status: 400 });
  assert.throws(() => validateSessionPatch({ title: 5 }), { status: 400 });
});

import { APP_CSP, EXPORT_CSP, SECURITY_HEADERS } from "../lib/http-util.js";
test("CSP：頁面禁止 inline script、物件、外框；匯出頁在沙箱裡", () => {
  assert.match(APP_CSP, /script-src 'self';/);
  assert.doesNotMatch(APP_CSP, /script-src[^;]*unsafe/);
  for (const d of ["object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'"])
    assert.ok(APP_CSP.includes(d), d);
  assert.match(EXPORT_CSP, /sandbox allow-scripts allow-modals/);
  assert.doesNotMatch(EXPORT_CSP, /allow-same-origin/);
  assert.equal(SECURITY_HEADERS["x-content-type-options"], "nosniff");
  assert.equal(SECURITY_HEADERS["referrer-policy"], "no-referrer");
});
