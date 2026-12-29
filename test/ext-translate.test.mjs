import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createExtTranslate, isAllowedOrigin, firstParagraph } from "../lib/ext-translate.js";

const EXT = "chrome-extension://" + "a".repeat(32);

test("isAllowedOrigin: 只接受 chrome-extension 或沒有 Origin", () => {
  assert.equal(isAllowedOrigin(undefined), true);
  assert.equal(isAllowedOrigin(EXT), true);
  assert.equal(isAllowedOrigin("https://evil.example"), false);
  assert.equal(isAllowedOrigin("chrome-extension://short"), false);
});

test("firstParagraph 只取第一段並去引號", () => {
  assert.equal(firstParagraph("「你好」\n\n註解"), "你好");
});

async function withServer(ext, fn) {
  const server = http.createServer((req, res) => ext.handle(req, res) || (res.writeHead(404), res.end()));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try { await fn(`http://127.0.0.1:${server.address().port}/api/ext/translate`); } finally { server.close(); }
}

test("POST 翻譯：共用主模型、回傳繁體、CORS 標頭", async () => {
  const mainLlama = { running: true, ensure: async () => "http://main" };
  let calledUrl = "";
  const fetchImpl = async (url) => { calledUrl = url; return new Response(JSON.stringify({ choices: [{ message: { content: "这是测试\n\n多余" } }] })); };
  const ext = createExtTranslate({ port: 1, mainLlama, mainModelFile: () => "HY-MT1.5-1.8B-Q8_0.gguf", modelPath: (f) => f, fetchImpl, log: () => {} });
  await withServer(ext, async (url) => {
    const r = await fetch(url, { method: "POST", headers: { origin: EXT, "content-type": "application/json" }, body: JSON.stringify({ text: "This is a test", model: "HY-MT1.5-1.8B-Q8_0.gguf" }) });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), EXT);
    assert.equal((await r.json()).text, "這是測試");
    assert.equal(calledUrl, "http://main/v1/chat/completions");
    const bad = await fetch(url, { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" });
    assert.equal(bad.status, 403);
    const unknown = await fetch(url, { method: "POST", body: JSON.stringify({ text: "hi", model: "x.gguf" }) });
    assert.equal(unknown.status, 400);
  });
  ext.stop();
});
