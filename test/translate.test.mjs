import test from "node:test";
import assert from "node:assert/strict";
import { createTranslator, userPrompt } from "../lib/translate.js";

const cfgOA = {
  provider: "openai",
  openaiModel: "gpt-6-luna",
  claudeModel: "claude-haiku-5-5",
  openaiKey: "sk-test",
  anthropicKey: "",
};
const ok = (content) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
  text: async () => "",
});
const bad = (status, body = "err") => ({ ok: false, status, json: async () => ({}), text: async () => body });
const quiet = () => {};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("prompt 帶前 2 句上下文", () => {
  const p = userPrompt("C.", ["A.", "B0.", "B."]);
  assert.match(p, /Context:\nB0\.\nB\.\n\nTranslate:\nC\./);
  assert.doesNotMatch(p, /A\./);
  assert.equal(userPrompt("X."), "Translate:\nX.");
});

test("OpenAI：送 reasoning_effort none，回傳去引號", async () => {
  const calls = [];
  const t = createTranslator({
    getConfig: () => cfgOA,
    log: quiet,
    mock: false,
    fetchImpl: async (url, o) => {
      calls.push({ url, body: JSON.parse(o.body), auth: o.headers.authorization });
      return ok("「雜湊表」");
    },
  });
  assert.equal(await t.translateOne("Hash table.", ["prev"]), "雜湊表");
  assert.equal(calls[0].url, "https://api.openai.com/v1/chat/completions");
  assert.equal(calls[0].body.model, "gpt-6-luna");
  assert.equal(calls[0].body.reasoning_effort, "none");
  assert.equal(calls[0].auth, "Bearer sk-test");
  assert.match(calls[0].body.messages[1].content, /Context:\nprev/);
});

test("OpenAI：reasoning_effort 回 400 → 不帶引數重試，之後記住", async () => {
  const bodies = [];
  const t = createTranslator({
    getConfig: () => cfgOA,
    log: quiet,
    mock: false,
    fetchImpl: async (u, o) => {
      const b = JSON.parse(o.body);
      bodies.push(b);
      return "reasoning_effort" in b ? bad(400, "unsupported reasoning_effort") : ok("好");
    },
  });
  assert.equal(await t.translateOne("Good."), "好");
  assert.equal(await t.translateOne("Good."), "好");
  assert.deepEqual(
    bodies.map((b) => "reasoning_effort" in b),
    [true, false, false],
  );
});

test("非 gpt-5/6 模型不送 reasoning_effort", async () => {
  let b;
  const t = createTranslator({
    getConfig: () => ({ ...cfgOA, openaiModel: "gpt-4.1-mini" }),
    log: quiet,
    mock: false,
    fetchImpl: async (u, o) => {
      b = JSON.parse(o.body);
      return ok("x");
    },
  });
  await t.translateOne("x");
  assert.ok(!("reasoning_effort" in b));
});

test("Claude：引數正確、檢查 stop_reason", async () => {
  let made, params;
  class FakeAnthropic {
    constructor(o) {
      made = o;
      this.messages = {
        create: async (p) => {
          params = p;
          return { stop_reason: "end_turn", content: [{ type: "text", text: "早安，各位。" }] };
        },
      };
    }
  }
  const t = createTranslator({
    getConfig: () => ({ ...cfgOA, provider: "claude", anthropicKey: "sk-ant" }),
    AnthropicCls: FakeAnthropic,
    log: quiet,
    mock: false,
  });
  assert.equal(await t.translateOne("Good morning, everyone."), "早安，各位。");
  assert.equal(made.apiKey, "sk-ant");
  assert.equal(params.model, "claude-haiku-5-5");
  assert.equal(params.max_tokens, 1024);
  assert.deepEqual(params.output_config, { effort: "low" });
  assert.deepEqual(params.thinking, { type: "disabled" });
  assert.ok(!("temperature" in params) && !("top_p" in params));
  assert.equal(params.messages.length, 1);
  assert.equal(params.messages[0].role, "user");

  class Refuse {
    constructor() {
      this.messages = { create: async () => ({ stop_reason: "refusal", content: [] }) };
    }
  }
  const t2 = createTranslator({
    getConfig: () => ({ ...cfgOA, provider: "claude", anthropicKey: "k" }),
    AnthropicCls: Refuse,
    log: quiet,
    mock: false,
  });
  await assert.rejects(t2.translateOne("x"), /拒絕/);
});

test("佇列：失敗退避重試，不丟句子；並行；去重", async () => {
  let n = 0,
    inflight = 0,
    maxIn = 0;
  const t = createTranslator({
    getConfig: () => cfgOA,
    log: quiet,
    mock: false,
    backoff: () => 20,
    concurrency: 3,
    fetchImpl: async (u, o) => {
      inflight++;
      maxIn = Math.max(maxIn, inflight);
      await wait(10);
      inflight--;
      const en = JSON.parse(o.body).messages[1].content.split("\n").at(-1);
      if (en === "L1" && n++ < 2) throw new Error("offline");
      return ok("譯" + en);
    },
  });
  const got = {};
  for (const en of ["L0", "L1", "L2", "L3"])
    t.enqueue({ key: "s#" + en, en, onDone: (zh) => (got[en] = zh) });
  assert.equal(t.enqueue({ key: "s#L0", en: "L0", onDone() {} }), false);
  assert.equal(t.pending("s#"), 4);
  for (let k = 0; k < 100 && Object.keys(got).length < 4; k++) await wait(10);
  assert.deepEqual(got, { L0: "譯L0", L1: "譯L1", L2: "譯L2", L3: "譯L3" });
  assert.equal(t.pending(), 0);
  assert.ok(maxIn > 1 && maxIn <= 3);
});

test("沒有 key：留在佇列，設定 key 後 kick 立即完成", async () => {
  const cfg = { ...cfgOA, openaiKey: "" };
  let fetched = 0;
  const t = createTranslator({
    getConfig: () => cfg,
    log: quiet,
    mock: false,
    fetchImpl: async () => {
      fetched++;
      return ok("好");
    },
  });
  let zh = null;
  t.enqueue({ key: "a#0", en: "Hi.", onDone: (z) => (zh = z) });
  await wait(30);
  assert.equal(zh, null);
  assert.equal(fetched, 0);
  assert.equal(t.pending(), 1);
  cfg.openaiKey = "sk";
  t.kick();
  await wait(30);
  assert.equal(zh, "好");
});

test("mock 模式：約 300ms 回傳【譯】", async () => {
  const t = createTranslator({ getConfig: () => cfgOA, log: quiet, mock: true, mockMs: 300 });
  const t0 = Date.now();
  assert.equal(await t.translateOne("x"), "【譯】x");
  assert.ok(Date.now() - t0 >= 290);
});

test("本地 Hunyuan：官方模板與引數、簡轉繁、去掉多餘說明", async () => {
  let url, b;
  const t = createTranslator({
    getConfig: () => ({ ...cfgOA, provider: "local" }),
    log: quiet,
    mock: false,
    ensureLocal: async () => "http://127.0.0.1:9",
    fetchImpl: async (u, o) => {
      url = u;
      b = JSON.parse(o.body);
      return ok("這是軟體的資料結構。\n\n說明：……");
    },
  });
  assert.equal(await t.translateOne("This is the data structure of the software."), "這是軟體的資料結構。");
  assert.equal(url, "http://127.0.0.1:9/v1/chat/completions");
  assert.equal(b.messages.length, 1);
  assert.match(b.messages[0].content, /^把下面的文本翻譯成繁體中文.*不要額外解釋。\n\nThis is/);
  assert.deepEqual([b.top_k, b.top_p, b.repeat_penalty, b.temperature], [20, 0.6, 1.05, 0.7]);
});
