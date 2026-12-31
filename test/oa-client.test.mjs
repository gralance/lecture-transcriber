import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeBaseUrl, redactKey, testConnection } from "../lib/oa-client.js";
import { createTranslator } from "../lib/translate.js";

test("normalizeBaseUrl：只接受 http/https，去結尾 / 與 /chat/completions", () => {
  assert.equal(normalizeBaseUrl("http://localhost:11434/v1/"), "http://localhost:11434/v1");
  assert.equal(normalizeBaseUrl("https://x.example/v1/chat/completions"), "https://x.example/v1");
  for (const bad of [
    "",
    "ftp://x/v1",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "not a url",
    "http://u:p@x/v1",
  ])
    assert.equal(normalizeBaseUrl(bad), "", bad);
});
test("redactKey：key 與 sk- 開頭的字串都被遮住", () => {
  assert.equal(redactKey("bad key mykey-1234 here", "mykey-1234"), "bad key *** here");
  assert.equal(
    redactKey("Incorrect API key provided: sk-abcdEFGHIJKLMNOP"),
    "Incorrect API key provided: sk-abcd***",
  );
});
test("testConnection：GET {base}/models，帶 Bearer，回傳模型 id（OpenAI 與 Ollama 格式）", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, auth: init.headers.authorization };
    return new Response(JSON.stringify({ data: [{ id: "qwen3:8b" }, { id: "llama3" }] }));
  };
  assert.deepEqual(
    await testConnection({ baseUrl: "http://localhost:11434/v1/", key: "k123456", fetchImpl }),
    { ok: true, models: ["qwen3:8b", "llama3"] },
  );
  assert.deepEqual(seen, { url: "http://localhost:11434/v1/models", auth: "Bearer k123456" });
  const noKey = async (url, init) => {
    assert.equal(init.headers.authorization, undefined);
    return new Response(JSON.stringify({ models: [{ name: "a" }] }));
  };
  assert.deepEqual(await testConnection({ baseUrl: "http://h/v1", fetchImpl: noKey }), {
    ok: true,
    models: ["a"],
  });
});
test("testConnection：錯誤不含 key；不合法網址不發請求", async () => {
  const key = "secret-key-9999";
  const r = await testConnection({
    baseUrl: "http://h/v1",
    key,
    fetchImpl: async () => new Response(`bad key ${key}`, { status: 401 }),
  });
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.error, /secret-key/);
  let called = false;
  assert.equal(
    (
      await testConnection({
        baseUrl: "ftp://h",
        fetchImpl: async () => {
          called = true;
        },
      })
    ).ok,
    false,
  );
  assert.equal(called, false);
});

const cfgCustom = {
  provider: "custom",
  customBaseUrl: "http://localhost:1234/v1",
  customModel: "qwen3:8b",
  customKey: "lm-studio-key",
};
test("custom provider：送到 {base}/chat/completions，帶 model 與 Bearer，不送 reasoning_effort", async () => {
  const calls = [];
  const t = createTranslator({
    getConfig: () => cfgCustom,
    log: () => {},
    mock: false,
    fetchImpl: async (url, o) => {
      calls.push({ url, body: JSON.parse(o.body), auth: o.headers.authorization });
      return {
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: "「雜湊表」" } }] }),
      };
    },
  });
  assert.equal(await t.translateOne("Hash table."), "雜湊表");
  assert.equal(calls[0].url, "http://localhost:1234/v1/chat/completions");
  assert.equal(calls[0].body.model, "qwen3:8b");
  assert.equal(calls[0].auth, "Bearer lm-studio-key");
  assert.equal("reasoning_effort" in calls[0].body, false);
});
test("custom provider：沒有 key 不送 Authorization；錯誤訊息不含 key；沒設定網址 → noKey", async () => {
  let auth = "x";
  const t = createTranslator({
    getConfig: () => ({ ...cfgCustom, customKey: "" }),
    log: () => {},
    mock: false,
    fetchImpl: async (url, o) => {
      auth = o.headers.authorization;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "好" } }] }) };
    },
  });
  assert.equal(await t.translateOne("Ok."), "好");
  assert.equal(auth, undefined);
  const t2 = createTranslator({
    getConfig: () => cfgCustom,
    log: () => {},
    mock: false,
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => "invalid lm-studio-key" }),
  });
  await assert.rejects(
    t2.translateOne("x"),
    (e) => !/lm-studio-key/.test(e.message) && /自訂服務 401/.test(e.message),
  );
  const t3 = createTranslator({
    getConfig: () => ({ ...cfgCustom, customBaseUrl: "" }),
    log: () => {},
    mock: false,
  });
  await assert.rejects(t3.translateOne("x"), (e) => e.noKey === true);
});

test("設定：custom 網址驗證、key 不回傳給網頁（只給是否設定與末四碼）", async () => {
  process.env.LT_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ltcfg-"));
  const { saveConfig, publicConfig } = await import("../lib/config.js?custom");
  saveConfig({ provider: "custom", customBaseUrl: "javascript:alert(1)", customModel: "m" });
  assert.equal(publicConfig().customBaseUrl, "");
  assert.equal(publicConfig().hasKey, false);
  saveConfig({ customBaseUrl: "http://localhost:11434/v1/", customKey: "ollama-secret-ABCD" });
  const pc = publicConfig();
  assert.equal(pc.provider, "custom");
  assert.equal(pc.customBaseUrl, "http://localhost:11434/v1");
  assert.equal(pc.hasCustomKey, true);
  assert.equal(pc.customKeyTail, "ABCD");
  assert.equal(pc.hasKey, true);
  assert.equal(pc.model, "m");
  assert.doesNotMatch(JSON.stringify(pc), /ollama-secret/);
  fs.rmSync(process.env.LT_CONFIG_DIR, { recursive: true });
});
