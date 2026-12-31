import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createExtTranslate, isAllowedOrigin, firstParagraph, splitSentences } from "../lib/ext-translate.js";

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
  try {
    await fn(`http://127.0.0.1:${server.address().port}/api/ext/translate`);
  } finally {
    server.close();
  }
}

test("splitSentences：按句切開，縮寫不切", () => {
  assert.deepEqual(splitSentences("Hi there. How are you? Fine, e.g. Good."), [
    "Hi there.",
    "How are you?",
    "Fine, e.g. Good.",
  ]);
  assert.deepEqual(splitSentences("one sentence"), ["one sentence"]);
});

const fakeLlama = () => ({ ensure: async () => "http://main", stop() {} });

test("多句段落：按句並行翻譯、依序接起來", async () => {
  const fetchImpl = async (_url, init) => {
    const content = JSON.parse(init.body).messages[0].content;
    const zh = content.endsWith("B.") ? "乙。" : "甲。";
    await new Promise((r) => setTimeout(r, zh === "甲。" ? 30 : 0));
    return new Response(JSON.stringify({ choices: [{ message: { content: zh } }] }));
  };
  const ext = createExtTranslate({
    port: 1,
    modelPath: (f) => f,
    createLlamaImpl: fakeLlama,
    fetchImpl,
    log: () => {},
  });
  await withServer(ext, async (url) => {
    const r = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ text: "Sentence A. Sentence B.", model: "HY-MT1.5-1.8B-Q8_0.gguf" }),
    });
    assert.equal((await r.json()).text, "甲。乙。");
  });
});

test("POST 翻譯：回傳繁體、CORS 標頭、拒絕其他來源", async () => {
  let calledUrl = "";
  const fetchImpl = async (url) => {
    calledUrl = url;
    return new Response(JSON.stringify({ choices: [{ message: { content: "这是测试\n\n多余" } }] }));
  };
  const ext = createExtTranslate({
    port: 1,
    modelPath: (f) => f,
    createLlamaImpl: fakeLlama,
    fetchImpl,
    log: () => {},
  });
  await withServer(ext, async (url) => {
    const r = await fetch(url, {
      method: "POST",
      headers: { origin: EXT, "content-type": "application/json" },
      body: JSON.stringify({ text: "This is a test", model: "HY-MT1.5-1.8B-Q8_0.gguf" }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), EXT);
    assert.equal((await r.json()).text, "這是測試");
    assert.equal(calledUrl, "http://main/v1/chat/completions");
    const bad = await fetch(url, { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" });
    assert.equal(bad.status, 403);
    const unknown = await fetch(url, {
      method: "POST",
      body: JSON.stringify({ text: "hi", model: "x.gguf" }),
    });
    assert.equal(unknown.status, 400);
  });
  ext.stop();
});

test("maxTokensFor: Japanese (no spaces) gets a budget by characters, English by words", async () => {
  const { maxTokensFor } = await import("../lib/ext-translate.js");
  assert.strictEqual(maxTokensFor("one two three"), 52);
  assert.ok(maxTokensFor("吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。") >= 100);
});
