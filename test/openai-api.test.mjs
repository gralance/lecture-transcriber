import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createExtEngine, createLegacyExtRoute, llamaBody } from "../lib/ext-translate.js";
import {
  createOpenAiApi,
  lastUserMessage,
  errorBody,
  resolveModel,
  completionBody,
} from "../lib/openai-api.js";

const EXT = "chrome-extension://" + "a".repeat(32);
const M = "HY-MT1.5-1.8B-Q8_0.gguf";
const quiet = () => {};

function fakeUpstream(reply = (b) => ({ content: "译文：" + b.messages[0].content.split("\n\n")[1] })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body });
    const r = await reply(body, init);
    if (r instanceof Response) return r;
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: r.content } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    );
  };
  return { calls, fetchImpl };
}
const fakeLlama =
  (opts = {}) =>
  () => ({ ensure: opts.ensure || (async () => "http://llama"), stop() {} });

async function withApp(
  { fetchImpl, ensure, available = [M, "Hunyuan-MT-7B.Q4_K_M.gguf"], timeoutMs } = {},
  fn,
) {
  const engine = createExtEngine({
    port: 1,
    modelPath: (f) => f,
    createLlamaImpl: fakeLlama({ ensure }),
    fetchImpl,
    mock: false,
    timeoutMs,
  });
  const legacy = createLegacyExtRoute({ engine, log: quiet });
  const v1 = createOpenAiApi({ engine, availableModels: () => available, defaultModel: () => M, log: quiet });
  const server = http.createServer(
    (req, res) => legacy.handle(req, res) || v1.handle(req, res) || (res.writeHead(404), res.end()),
  );
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    server.close();
  }
}
const post = (url, body, headers = {}) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const legacyCall = (base, b) => post(base + "/api/ext/translate", b);
const v1Call = (base, b, h) => post(base + "/v1/chat/completions", b, h);

test("lastUserMessage：取最後一則 user，忽略 system/assistant；支援 content 陣列", () => {
  assert.equal(
    lastUserMessage([
      { role: "system", content: "S" },
      { role: "user", content: "A" },
      { role: "assistant", content: "x" },
      { role: "user", content: "B" },
    ]),
    "B",
  );
  assert.equal(
    lastUserMessage([
      {
        role: "user",
        content: [{ type: "text", text: "a" }, { type: "image_url" }, { type: "text", text: "b" }],
      },
    ]),
    "a\nb",
  );
  assert.equal(lastUserMessage([{ role: "system", content: "S" }]), "");
  assert.equal(lastUserMessage(null), "");
});
test("errorBody：OpenAI 錯誤格式", () => {
  assert.deepEqual(errorBody(400, "bad", "x"), {
    error: { message: "bad", type: "invalid_request_error", code: "x" },
  });
  assert.equal(errorBody(502, "up").error.type, "api_error");
  assert.equal(errorBody(403, "no").error.type, "permission_error");
});
test("resolveModel：不認得或空白 → 預設", () => {
  assert.equal(resolveModel("", [M], M), M);
  assert.equal(resolveModel("gpt-4", [M], M), M);
  assert.equal(
    resolveModel("Hunyuan-MT-7B.Q4_K_M.gguf", [M, "Hunyuan-MT-7B.Q4_K_M.gguf"], M),
    "Hunyuan-MT-7B.Q4_K_M.gguf",
  );
});
test("completionBody：沒有 usage 就不帶", () => {
  const b = completionBody({ model: M, content: "x" });
  assert.equal(b.object, "chat.completion");
  assert.equal("usage" in b, false);
});

test("GET /v1/models：OpenAI list 形狀，只列可用模型", async () => {
  await withApp({ available: [M] }, async (base) => {
    const r = await fetch(base + "/v1/models", { headers: { authorization: "Bearer dummy" } });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), {
      object: "list",
      data: [{ id: M, object: "model", owned_by: "local" }],
    });
  });
});

test("POST /v1/chat/completions：回應形狀、usage 合計、system 被忽略、Bearer 被接受", async () => {
  const up = fakeUpstream(() => ({ content: "这是测试" }));
  await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
    const r = await v1Call(
      base,
      {
        model: "",
        messages: [
          { role: "system", content: "You are a pirate" },
          { role: "user", content: "This is a test" },
        ],
      },
      { authorization: "Bearer sk-dummy" },
    );
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.match(j.id, /^chatcmpl-/);
    assert.equal(j.object, "chat.completion");
    assert.equal(typeof j.created, "number");
    assert.equal(j.model, M);
    assert.deepEqual(j.choices, [
      { index: 0, message: { role: "assistant", content: "這是測試" }, finish_reason: "stop" },
    ]);
    assert.deepEqual(j.usage, { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 });
    assert.equal(up.calls.length, 1);
    assert.doesNotMatch(JSON.stringify(up.calls[0].body), /pirate/);
  });
});

test("來源檢查：其他網站 403；chrome-extension 有 CORS；同源頁面可用；preflight 只回 chrome-extension", async () => {
  const up = fakeUpstream();
  await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
    const msg = { messages: [{ role: "user", content: "Hi." }] };
    const evil = await v1Call(base, msg, { origin: "https://evil.example" });
    assert.equal(evil.status, 403);
    assert.equal((await evil.json()).error.type, "permission_error");
    assert.equal(evil.headers.get("access-control-allow-origin"), null);
    assert.equal(
      (await fetch(base + "/v1/models", { headers: { origin: "https://evil.example" } })).status,
      403,
    );
    const ext = await v1Call(base, msg, { origin: EXT });
    assert.equal(ext.status, 200);
    assert.equal(ext.headers.get("access-control-allow-origin"), EXT);
    const same = await v1Call(base, msg, { origin: base });
    assert.equal(same.status, 200);
    assert.equal(same.headers.get("access-control-allow-origin"), null);
    const pre = await fetch(base + "/v1/chat/completions", { method: "OPTIONS", headers: { origin: EXT } });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get("access-control-allow-headers"), /authorization/);
    assert.equal(
      (await fetch(base + "/v1/chat/completions", { method: "OPTIONS", headers: { origin: base } })).status,
      403,
    );
  });
});

test("錯誤：OpenAI 錯誤形狀與狀態碼（bad json / 沒有 user / 太長 / 本文太大 / 405 / 404）", async () => {
  await withApp({ fetchImpl: fakeUpstream().fetchImpl }, async (base) => {
    const cases = [
      [await v1Call(base, "{nope"), 400],
      [await v1Call(base, { messages: [{ role: "system", content: "x" }] }), 400],
      [await v1Call(base, { messages: [{ role: "user", content: "x".repeat(2001) }] }), 400],
      [await v1Call(base, { messages: [{ role: "user", content: "x".repeat(70000) }] }), 413],
      [await fetch(base + "/v1/chat/completions"), 405],
      [await fetch(base + "/v1/embeddings", { method: "POST", body: "{}" }), 404],
    ];
    for (const [r, code] of cases) {
      assert.equal(r.status, code);
      const j = await r.json();
      assert.equal(typeof j.error.message, "string");
      assert.equal(typeof j.error.type, "string");
      assert.ok("code" in j.error);
    }
  });
});

test("stream:true：SSE chat.completion.chunk 逐句、依序、以 [DONE] 結束", async () => {
  const up = fakeUpstream(async (b) => {
    const s = b.messages[0].content.split("\n\n")[1];
    await new Promise((r) => setTimeout(r, s.startsWith("A") ? 30 : 0));
    return { content: s.startsWith("A") ? "甲。" : "乙。" };
  });
  await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
    const r = await v1Call(base, { stream: true, messages: [{ role: "user", content: "A one. B two." }] });
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /event-stream/);
    const events = (await r.text())
      .split("\n\n")
      .filter(Boolean)
      .map((l) => l.replace(/^data: /, ""));
    assert.equal(events.at(-1), "[DONE]");
    const chunks = events.slice(0, -1).map((e) => JSON.parse(e));
    assert.ok(chunks.every((c) => c.object === "chat.completion.chunk" && c.model === M));
    assert.equal(chunks[0].choices[0].delta.role, "assistant");
    assert.equal(chunks.map((c) => c.choices[0].delta.content || "").join(""), "甲。乙。");
    assert.equal(chunks.at(-1).choices[0].finish_reason, "stop");
  });
});

const EQUIV_INPUTS = [
  { name: "英文段落（按句切）", text: "Hash tables are fast. They use buckets, e.g. arrays." },
  { name: "日文 + source_lang", text: "吾輩は猫である。名前はまだ無い。", lang: "ja" },
  { name: "簡體輸出 → s2twp", text: "Software is information.", reply: "软件是信息。" },
  { name: "模型多寫一段與引號", text: "Hello.", reply: "「你好。」\n\n注：這是問候" },
  { name: "temperature 0", text: "Fixed.", temperature: 0 },
];
for (const inp of EQUIV_INPUTS) {
  test(`等價：${inp.name}`, async () => {
    const up = fakeUpstream((b) => ({
      content: inp.reply || "译：" + b.messages[0].content.split("\n\n")[1],
    }));
    await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
      const a = await (
        await legacyCall(base, { text: inp.text, model: M, lang: inp.lang, temperature: inp.temperature })
      ).json();
      const legacyBodies = up.calls.splice(0).map((c) => c.body);
      const b = await (
        await v1Call(base, {
          model: M,
          source_lang: inp.lang,
          temperature: inp.temperature,
          messages: [{ role: "user", content: inp.text }],
        })
      ).json();
      const v1Bodies = up.calls.splice(0).map((c) => c.body);
      const byPrompt = (x, y) => (x.messages[0].content < y.messages[0].content ? -1 : 1);
      assert.deepEqual(v1Bodies.sort(byPrompt), legacyBodies.sort(byPrompt));
      assert.ok(legacyBodies.length >= 1);
      if (inp.temperature === 0) assert.equal(legacyBodies[0].temperature, 0);
      assert.equal(b.choices[0].message.content, a.text);
      assert.ok(a.text.length > 0);
    });
  });
}
test("等價：送給 llama-server 的本文 = llamaBody（prompt、top_k/top_p/repeat_penalty/temperature、max_tokens、cache_prompt）", async () => {
  const up = fakeUpstream();
  await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
    await v1Call(base, { messages: [{ role: "user", content: "One sentence" }] });
    assert.deepEqual(up.calls[0].body, llamaBody("One sentence"));
    assert.equal(up.calls[0].url, "http://llama/v1/chat/completions");
  });
});
test("等價：空字串與超長文字兩邊都 400，且都不呼叫 llama-server", async () => {
  const up = fakeUpstream();
  await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
    for (const text of ["", "   ", "x".repeat(2001)]) {
      const a = await legacyCall(base, { text, model: M });
      const b = await v1Call(base, { model: M, messages: [{ role: "user", content: text }] });
      assert.equal(a.status, 400);
      assert.equal(b.status, 400);
      assert.equal((await a.json()).error, (await b.json()).error.message);
    }
    assert.equal(up.calls.length, 0);
  });
});
test("等價：warm 兩邊都只啟動同一個模型、不翻譯", async () => {
  const warmed = [];
  const up = fakeUpstream();
  await withApp(
    {
      fetchImpl: up.fetchImpl,
      ensure: async () => {
        warmed.push(1);
        return "http://llama";
      },
    },
    async (base) => {
      const a = await (await legacyCall(base, { warm: true, model: M })).json();
      const b = await (await v1Call(base, { warm: true, model: M })).json();
      assert.deepEqual(a, { ready: true, model: M });
      assert.deepEqual(b, a);
      assert.equal(warmed.length, 2);
      assert.equal(up.calls.length, 0);
    },
  );
});
test("等價錯誤：llama-server 起不來 → 兩邊都失敗（舊 502 {error}，新 502 api_error），訊息相同", async () => {
  await withApp(
    {
      ensure: async () => {
        throw new Error("llama-server 啟動失敗");
      },
      fetchImpl: fakeUpstream().fetchImpl,
    },
    async (base) => {
      const a = await legacyCall(base, { text: "Hi.", model: M });
      const b = await v1Call(base, { model: M, messages: [{ role: "user", content: "Hi." }] });
      assert.equal(a.status, 502);
      assert.equal(b.status, 502);
      const ja = await a.json(),
        jb = await b.json();
      assert.equal(jb.error.message, ja.error);
      assert.equal(jb.error.code, "model_unavailable");
    },
  );
});
test("等價錯誤：llama-server 回 500 → 兩邊同訊息", async () => {
  const up = fakeUpstream(() => new Response("boom", { status: 500 }));
  await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
    const ja = await (await legacyCall(base, { text: "Hi.", model: M })).json();
    const r = await v1Call(base, { model: M, messages: [{ role: "user", content: "Hi." }] });
    assert.equal(r.status, 502);
    assert.equal((await r.json()).error.message, ja.error);
  });
});
test("等價錯誤：逾時 → 舊 502、新 504（code timeout），訊息相同", async () => {
  const fetchImpl = (url, init) =>
    new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(init.signal.reason)));
  await withApp({ fetchImpl, timeoutMs: 30 }, async (base) => {
    const a = await legacyCall(base, { text: "Hi.", model: M });
    const b = await v1Call(base, { model: M, messages: [{ role: "user", content: "Hi." }] });
    assert.equal(a.status, 502);
    assert.equal(b.status, 504);
    const jb = await b.json();
    assert.equal(jb.error.message, (await a.json()).error);
    assert.equal(jb.error.code, "timeout");
  });
});
test("模型不存在：舊介面 400；/v1 依 OpenAI 慣例改用預設模型（刻意的差異）", async () => {
  const up = fakeUpstream();
  await withApp({ fetchImpl: up.fetchImpl }, async (base) => {
    assert.equal((await legacyCall(base, { text: "Hi.", model: "nope.gguf" })).status, 400);
    const r = await v1Call(base, { model: "nope.gguf", messages: [{ role: "user", content: "Hi." }] });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).model, M);
  });
});
