import { createLlama } from "./llama.js";
import { toTaiwan } from "./translate.js";
import { LOCAL_MODELS } from "./config.js";
import { isSameOriginLocal } from "./http-util.js";

const ROUTE = "/api/ext/translate";
const EXT_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
export const MAX_CHARS = 2000;
const SLOTS = 4;
export const MAX_BODY_CHARS = 64 * 1024;
export const DEFAULT_TEMPERATURE = 0.7;
export const EXT_LLAMA_ARGS = ["-np", String(SLOTS), "-c", String(2048 * SLOTS), "-fa", "on", "-cb"];

export const isExtensionOrigin = (origin) => EXT_ORIGIN.test(String(origin || ""));
export const isAllowedOrigin = (origin) => !origin || isExtensionOrigin(origin);
export const isAllowedRequest = (headers) => isAllowedOrigin(headers.origin) || isSameOriginLocal(headers);
export function corsHeaders(origin, methods = "POST") {
  if (!isExtensionOrigin(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": methods,
    "access-control-allow-headers": "content-type, authorization",
    vary: "origin",
  };
}
export async function readLimitedJson(req, max = MAX_BODY_CHARS) {
  let raw = "";
  for await (const c of req) {
    raw += c;
    if (raw.length > max) throw Object.assign(new Error("body too large"), { status: 413 });
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    throw Object.assign(new Error("bad json"), { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw Object.assign(new Error("body must be a JSON object"), { status: 400 });
  return body;
}

export const translatePrompt = (text) => `把下面的文本翻譯成繁體中文（臺灣用語），不要額外解釋。\n\n${text}`;
export function splitSentences(text) {
  const out = String(text)
    .trim()
    .split(/(?<=[.!?]["')\]]?)\s+(?=["'([]?[A-Z0-9])/)
    .map((x) => x.trim())
    .filter(Boolean);
  const merged = [];
  for (const s of out) {
    if (
      merged.length &&
      /\b(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|Fig|No)\.$/i.test(merged[merged.length - 1])
    )
      merged[merged.length - 1] += " " + s;
    else merged.push(s);
  }
  return merged;
}
export function maxTokensFor(text) {
  const t = String(text);
  const words = t.split(/\s+/).filter(Boolean).length;
  const cjk = (t.match(/[\u3040-\u30ff\uac00-\ud7af\u3400-\u9fff]/g) || []).length;
  return Math.min(1024, 40 + Math.max(words * 4, cjk * 2));
}
export const firstParagraph = (s) =>
  String(s || "")
    .trim()
    .split(/\n\s*\n/)[0]
    .trim()
    .replace(/^["「『]+|["」』]+$/g, "")
    .trim();
export const isKnownModel = (m) => LOCAL_MODELS.some((x) => x.file === m);
export const pickTemperature = (t) => (typeof t === "number" && t >= 0 && t <= 2 ? t : DEFAULT_TEMPERATURE);
export function llamaBody(sentence, temperature = DEFAULT_TEMPERATURE) {
  return {
    messages: [{ role: "user", content: translatePrompt(sentence) }],
    top_k: 20,
    top_p: 0.6,
    repeat_penalty: 1.05,
    temperature,
    max_tokens: maxTokensFor(sentence),
    cache_prompt: true,
  };
}
export function checkText(text) {
  const t = String(text || "").trim();
  if (!t || t.length > MAX_CHARS)
    throw Object.assign(new Error(`text 必須是 1–${MAX_CHARS} 字`), { status: 400, code: "invalid_text" });
  return t;
}

const httpError = (message, status, code) => Object.assign(new Error(message), { status, code });

export function upstreamFetchError(e) {
  if (e.name === "TimeoutError" || e.name === "AbortError") return httpError("本地模型逾時", 504, "timeout");
  return httpError("本地模型連線失敗：" + e.message, 502, "upstream_error");
}

async function postChat(fetchImpl, url, body, timeoutMs) {
  try {
    return await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify(body),
    });
  } catch (e) {
    throw upstreamFetchError(e);
  }
}

async function readTranslation(r) {
  if (!r.ok) {
    const detail = (await r.text().catch(() => "")).slice(0, 200);
    throw httpError(`本地模型 ${r.status}: ${detail}`, 502, "upstream_error");
  }
  const j = await r.json();
  const out = firstParagraph(j.choices?.[0]?.message?.content);
  if (!out) throw httpError("本地模型回傳空白", 502, "empty_output");
  return { text: toTaiwan(out), usage: j.usage || null };
}

export function createExtEngine({
  port,
  modelPath,
  createLlamaImpl = createLlama,
  fetchImpl = (...a) => fetch(...a),
  mock = !!process.env.TRANSLATE_MOCK,
  timeoutMs = 60000,
}) {
  let extModel = "";
  const extLlama = createLlamaImpl({ port, model: () => modelPath(extModel), args: EXT_LLAMA_ARGS });

  function ensure(model) {
    extModel = model;
    return mock ? Promise.resolve("mock") : extLlama.ensure();
  }

  async function translateOne(base, sentence, temperature) {
    if (mock) return { text: "【譯】" + sentence, usage: null };
    const url = base + "/v1/chat/completions";
    return readTranslation(await postChat(fetchImpl, url, llamaBody(sentence, temperature), timeoutMs));
  }

  async function translateParts({ text, model, temperature, split = true }) {
    const base = await ensure(model).catch((e) => {
      throw httpError(e.message, 502, "model_unavailable");
    });
    const sentences = split ? splitSentences(text) : [text];
    const parts = sentences.map((s) => translateOne(base, s, pickTemperature(temperature)));
    parts.forEach((p) => p.catch(() => {}));
    return parts;
  }

  async function translate(opts) {
    const done = await Promise.all(await translateParts(opts));
    return { text: done.map((d) => d.text).join(""), usage: sumUsage(done.map((d) => d.usage)) };
  }

  return { translate, translateParts, warm: ensure, stop: () => extLlama.stop() };
}
export function sumUsage(list) {
  if (!list.length || list.some((u) => !u)) return null;
  const prompt = list.reduce((a, u) => a + (u.prompt_tokens || 0), 0),
    completion = list.reduce((a, u) => a + (u.completion_tokens || 0), 0);
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

function sendLegacy(res, code, origin, body) {
  res.writeHead(code, { "content-type": "application/json", ...corsHeaders(origin) });
  res.end(body === undefined ? "" : JSON.stringify(body));
}

async function legacyWarm(engine, model) {
  try {
    await engine.warm(model);
    return [200, { ready: true, model }];
  } catch (e) {
    return [502, { error: e.message }];
  }
}

function legacyValidate(body) {
  try {
    const text = checkText(body.text);
    if (!isKnownModel(body.model)) return { error: [400, { error: "未知的模型：" + body.model }] };
    return { text };
  } catch (e) {
    return { error: [400, { error: e.message }] };
  }
}

async function legacyTranslate(engine, log, body, text) {
  const t0 = Date.now();
  try {
    const out = await engine.translate({
      text,
      model: body.model,
      sourceLang: body.lang,
      temperature: body.temperature,
      split: body.split !== false,
    });
    const ms = Date.now() - t0;
    log(`[ext] 翻譯 ${text.length} 字 ${ms} ms（${body.model}）`);
    return [200, { text: out.text, ms, model: body.model }];
  } catch (e) {
    log(`[ext] 翻譯失敗：${e.message}`);
    return [502, { error: e.message }];
  }
}

async function legacyResponse(req, engine, log) {
  let body;
  try {
    body = await readLimitedJson(req);
  } catch (e) {
    return [e.status || 400, { error: e.message }];
  }
  if (body.warm && isKnownModel(body.model)) return legacyWarm(engine, body.model);
  const { text, error } = legacyValidate(body);
  return error || legacyTranslate(engine, log, body, text);
}

export function legacyPreflight(method, headers) {
  if (!isAllowedRequest(headers)) return { code: 403, origin: null, body: { error: "forbidden origin" } };
  const origin = headers.origin;
  if (method === "OPTIONS") return { code: isExtensionOrigin(origin) ? 204 : 403, origin };
  if (method !== "POST") return { code: 405, origin, body: { error: "POST only" } };
  return null;
}

export function createLegacyExtRoute({ engine, log = (...a) => console.log(...a) }) {
  function handle(req, res) {
    if (!req.url.startsWith(ROUTE)) return false;
    const early = legacyPreflight(req.method, req.headers);
    if (early) {
      sendLegacy(res, early.code, early.origin, early.body);
      return true;
    }
    const origin = req.headers.origin;
    legacyResponse(req, engine, log)
      .then(([code, body]) => sendLegacy(res, code, origin, body))
      .catch((e) => {
        if (!res.headersSent) sendLegacy(res, 500, origin, { error: String(e.message || e) });
      });
    return true;
  }
  return { handle };
}

export function createExtTranslate({ log, ...opts }) {
  const engine = createExtEngine(opts);
  const legacy = createLegacyExtRoute({ engine, log });
  return { handle: legacy.handle, stop: engine.stop, engine };
}
