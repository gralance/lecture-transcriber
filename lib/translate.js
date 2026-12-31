import Anthropic from "@anthropic-ai/sdk";
import * as OpenCC from "opencc-js";
import { OPENAI_BASE_URL, postChat, redactKey } from "./oa-client.js";

const toTW = OpenCC.Converter({ from: "cn", to: "twp" });
export const toTaiwan = (s) => toTW(String(s || ""));

export const SYSTEM = `You are a live subtitle translator for a university lecture. Translate the English line the user marks as "Translate" into natural Traditional Chinese as used in Taiwan (繁體中文，臺灣用語).
- Output ONLY the translation of that line: no quotes, no notes, no romanization, no repetition of the context.
- The "Context" lines are earlier sentences, given only to resolve pronouns and terminology. Do not translate them.
- For technical terms you may add the English in parentheses on first use when it helps a student, e.g. 雜湊表（hash table）. Otherwise keep it concise.
- The English comes from speech recognition and may contain small errors; translate the intended meaning.`;

export function userPrompt(en, ctx = []) {
  const c = ctx.filter(Boolean).slice(-2);
  return (c.length ? `Context:\n${c.join("\n")}\n\n` : "") + `Translate:\n${en}`;
}
const clean = (s) =>
  String(s || "")
    .trim()
    .replace(/^["「『]+|["」』]+$/g, "")
    .trim();
export function takeLines(buf) {
  const lines = [];
  let k;
  while ((k = buf.indexOf("\n")) >= 0) {
    lines.push(buf.slice(0, k).trim());
    buf = buf.slice(k + 1);
  }
  return { lines, rest: buf };
}

export function sseData(line) {
  if (!line.startsWith("data:")) return null;
  const d = line.slice(5).trim();
  if (d === "[DONE]") return { done: true };
  try {
    return { piece: JSON.parse(d).choices?.[0]?.delta?.content || "" };
  } catch {
    return { piece: "" };
  }
}

const isEventStream = (r) => !!r.body && /event-stream/.test(r.headers?.get?.("content-type") || "");

async function readStream(body, onDelta) {
  const dec = new TextDecoder();
  let buf = "",
    text = "";
  for await (const chunk of body) {
    const { lines, rest } = takeLines(buf + dec.decode(chunk, { stream: true }));
    buf = rest;
    for (const line of lines) {
      const ev = sseData(line);
      if (ev?.done) return text;
      if (!ev?.piece) continue;
      text += ev.piece;
      onDelta?.(text);
    }
  }
  return text;
}

async function readChat(r, onDelta) {
  if (isEventStream(r)) return readStream(r.body, onDelta);
  const j = await r.json();
  return String(j.choices?.[0]?.message?.content || "");
}

const usesReasoningEffort = (m) => /^(gpt-[5-9]|o\d)/i.test(m);

export function chatBody(model, en, ctx, withEffort) {
  return {
    model,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: userPrompt(en, ctx) },
    ],
    stream: true,
    ...(withEffort ? { reasoning_effort: "none" } : {}),
  };
}

export function providerSpec(cfg) {
  if (cfg.provider === "custom")
    return {
      baseUrl: cfg.customBaseUrl,
      key: cfg.customKey,
      model: cfg.customModel,
      label: "自訂服務",
      allowEffort: false,
    };
  return {
    baseUrl: OPENAI_BASE_URL,
    key: cfg.openaiKey,
    model: cfg.openaiModel,
    label: "OpenAI",
    allowEffort: true,
  };
}

async function postWithEffortFallback(T, spec, en, ctx) {
  const { baseUrl, key, model } = spec;
  const req = (withEffort) =>
    postChat({
      baseUrl,
      key,
      fetchImpl: T.fetchImpl,
      timeoutMs: T.timeoutMs,
      body: chatBody(model, en, ctx, withEffort),
    });
  const want = spec.allowEffort && usesReasoningEffort(model) && !T.noEffort.has(model);
  const r = await req(want);
  if (!(want && r.status === 400)) return r;
  T.noEffort.add(model);
  return req(false);
}

async function openaiCompatible(T, spec, en, ctx, onPartial) {
  const r = await postWithEffortFallback(T, spec, en, ctx);
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    throw Object.assign(new Error(redactKey(`${spec.label} ${r.status}: ${t.slice(0, 200)}`, spec.key)), {
      status: r.status,
    });
  }
  const out = clean(await readChat(r, onPartial && ((t) => onPartial(clean(t)))));
  if (!out) throw new Error(`${spec.label} 回傳空白`);
  return out;
}

function claudeClient(T, key) {
  if (!T.claude || T.claudeKey !== key) {
    T.claude = new T.AnthropicCls({ apiKey: key, timeout: T.timeoutMs, maxRetries: 0 });
    T.claudeKey = key;
  }
  return T.claude;
}

export const claudeText = (msg) =>
  clean(
    (msg.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join(""),
  );

async function anthropic(T, cfg, en, ctx) {
  const msg = await claudeClient(T, cfg.anthropicKey).messages.create({
    model: cfg.claudeModel,
    max_tokens: 1024,
    system: SYSTEM,
    messages: [{ role: "user", content: userPrompt(en, ctx) }],
    output_config: { effort: "low" },
    thinking: { type: "disabled" },
  });
  if (msg.stop_reason === "refusal") throw new Error("Claude 拒絕翻譯");
  const out = claudeText(msg);
  if (!out) throw new Error(`Claude 回傳空白（${msg.stop_reason}）`);
  return out;
}

export const localBody = (en) => ({
  messages: [{ role: "user", content: `把下面的文本翻譯成繁體中文（臺灣用語），不要額外解釋。\n\n${en}` }],
  top_k: 20,
  top_p: 0.6,
  repeat_penalty: 1.05,
  temperature: 0.7,
  max_tokens: 256,
  stream: true,
});

const firstParagraph = (t) => clean(String(t || "").split(/\n\s*\n/)[0]);

async function local(T, en, onPartial) {
  if (!T.ensureLocal) throw new Error("本地模型未設定");
  const base = await T.ensureLocal();
  const r = await T.fetchImpl(base + "/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(T.timeoutMs),
    headers: { "content-type": "application/json" },
    body: JSON.stringify(localBody(en)),
  });
  if (!r.ok) throw new Error(`本地模型 ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
  const partial = (t) => {
    const p = firstParagraph(t);
    if (p) onPartial(toTW(p));
  };
  const out = firstParagraph(await readChat(r, onPartial && partial));
  if (!out) throw new Error("本地模型回傳空白");
  return toTW(out);
}

async function mockTranslate(mockMs, en, onPartial) {
  await new Promise((r) => setTimeout(r, mockMs / 2));
  onPartial?.("【譯】");
  await new Promise((r) => setTimeout(r, mockMs / 2));
  return "【譯】" + en;
}

const noKey = (message) => Object.assign(new Error(message), { noKey: true });

export function missingCredential(cfg) {
  if (cfg.provider === "local") return null;
  if (cfg.provider === "custom")
    return cfg.customBaseUrl && cfg.customModel ? null : "自訂服務未設定網址或模型";
  if (cfg.provider === "claude") return cfg.anthropicKey ? null : "沒有 Anthropic API key";
  return cfg.openaiKey ? null : "沒有 OpenAI API key";
}

async function translateOne(T, en, ctx = [], onPartial) {
  if (T.mock) return mockTranslate(T.mockMs, en, onPartial);
  const cfg = T.getConfig();
  const missing = missingCredential(cfg);
  if (missing) throw noKey(missing);
  if (cfg.provider === "local") return local(T, en, onPartial);
  if (cfg.provider === "claude") return anthropic(T, cfg, en, ctx);
  return openaiCompatible(T, providerSpec(cfg), en, ctx, onPartial);
}

export function engineLabel(cfg, mock) {
  if (mock) return "mock";
  if (cfg.provider === "local") return cfg.localModel;
  if (cfg.provider === "custom") return "custom:" + cfg.customModel;
  return cfg.provider;
}

function enqueue(T, job) {
  if (!job.en?.trim() || T.keys.has(job.key)) return false;
  T.keys.add(job.key);
  T.queue.push({ tries: 0, notBefore: 0, ...job, t0: Date.now() });
  pump(T);
  return true;
}

function pump(T) {
  clearTimeout(T.timer);
  T.timer = null;
  const now = Date.now();
  while (T.active < T.concurrency) {
    const k = T.queue.findIndex((j) => j.notBefore <= now);
    if (k < 0) break;
    run(T, T.queue.splice(k, 1)[0]);
  }
  if (T.queue.length) {
    const next = Math.min(...T.queue.map((j) => j.notBefore));
    T.timer = setTimeout(() => pump(T), Math.max(50, next - now));
  }
}

const safePartial = (fn) =>
  fn &&
  ((text) => {
    try {
      fn(text);
    } catch {}
  });

async function finishJob(T, job, zh, startedAt) {
  const ms = Date.now() - startedAt;
  T.keys.delete(job.key);
  T.lastError = "";
  const label = T.mock ? "mock" : engineLabel(T.getConfig(), false);
  T.log(`[zh] ${job.key} ${label} ${ms} ms（排隊+重試共 ${Date.now() - job.t0} ms）`);
  try {
    await job.onDone(zh, ms);
  } catch (e) {
    T.log("[zh] 存檔失敗", e.message);
  }
}

function retryJob(T, job, e) {
  T.lastError = e.message;
  const first = job.tries === 0;
  job.notBefore = Date.now() + (e.noKey ? 5000 : T.backoff(job.tries));
  job.tries++;
  if (!e.noKey || first) T.log(`[zh] ${job.key} 失敗（第 ${job.tries} 次），稍後重試：${e.message}`);
  T.queue.push(job);
}

async function run(T, job) {
  T.active++;
  const startedAt = Date.now();
  try {
    const zh = await translateOne(T, job.en, job.ctx, safePartial(job.onPartial));
    await finishJob(T, job, zh, startedAt);
  } catch (e) {
    retryJob(T, job, e);
  }
  T.active--;
  pump(T);
}

const TRANSLATOR_DEFAULTS = {
  fetchImpl: (...a) => fetch(...a),
  AnthropicCls: Anthropic,
  log: (...a) => console.log(...a),
  concurrency: 4,
  backoff: (n) => Math.min(30000, 1000 * 2 ** n),
  mockMs: 300,
  timeoutMs: 20000,
  ensureLocal: null,
};

function translatorState(options) {
  const T = { ...TRANSLATOR_DEFAULTS, mock: !!process.env.TRANSLATE_MOCK };
  for (const [k, v] of Object.entries(options)) if (v !== undefined) T[k] = v;
  return Object.assign(
    T,
    { noEffort: new Set(), claude: null, claudeKey: "", queue: [], keys: new Set() },
    {
      active: 0,
      timer: null,
      lastError: "",
    },
  );
}

export function createTranslator(options = {}) {
  const T = translatorState(options);
  return {
    translateOne: (en, ctx, onPartial) => translateOne(T, en, ctx, onPartial),
    enqueue: (job) => enqueue(T, job),
    kick() {
      for (const j of T.queue) j.notBefore = 0;
      pump(T);
    },
    pending: (prefix = "") => [...T.keys].filter((k) => k.startsWith(prefix)).length,
    get lastError() {
      return T.lastError;
    },
    get busy() {
      return T.active + T.queue.filter((j) => j.notBefore <= Date.now()).length;
    },
  };
}
