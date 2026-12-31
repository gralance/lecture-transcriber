// 本機翻譯引擎（HY-MT，獨立的 llama-server 在 PORT+3），給兩個 HTTP 介面共用：
//   - POST /v1/chat/completions、GET /v1/models：OpenAI 相容（lib/openai-api.js）← 新版擴充功能與其他工具用這個
//   - POST /api/ext/translate {text, model, lang?, temperature?, split?} → {text, ms, model}；{model, warm:true} → 只預先載入
//     【已棄用】只為舊版 FastTranslate 擴充功能保留；新程式請改用 /v1/chat/completions
// 兩個介面都呼叫同一個 engine.translate()（同樣的 prompt、引數、後處理），結果一致
// - 來源檢查（isAllowedRequest）：沒有 Origin（curl 等本機工具）、chrome-extension://、或本機同源頁面；伺服器本身只綁 127.0.0.1
// - 4 個 slot、flash attention、continuous batching，載入後一直保持就緒（與課堂即時翻譯分開，不會和上課字幕排隊）
// - 任何來源語言（HY-MT 支援 33 種）都翻成臺灣繁中（OpenCC s2twp）；日文等沒有空白的文字按字數估輸出長度
// - 段落按句子拆開、同時翻譯，全部完成後依序接起來
//   （實測：附上整段/前一句當上下文時，HY-MT 常把上下文也翻進去造成重複，所以每句單獨翻）
// log 標籤：[ext]
import { createLlama } from "./llama.js";
import { toTaiwan } from "./translate.js";
import { LOCAL_MODELS } from "./config.js";
import { isSameOriginLocal } from "./http-util.js";

const ROUTE = "/api/ext/translate";
const EXT_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
export const MAX_CHARS = 2000;
const SLOTS = 4;
export const MAX_BODY_CHARS = 64 * 1024; // text 最多 2000 字，本文不需要更大
export const DEFAULT_TEMPERATURE = 0.7;
// 每個 slot 2048 context；-fa on 省記憶體也較快；cache_prompt 讓同一段的上下文前綴可重用
export const EXT_LLAMA_ARGS = ["-np", String(SLOTS), "-c", String(2048 * SLOTS), "-fa", "on", "-cb"];

export const isExtensionOrigin = (origin) => EXT_ORIGIN.test(String(origin || ""));
/** 舊的只看 Origin 的檢查（沒有 Origin 或 chrome-extension） */
export const isAllowedOrigin = (origin) => !origin || isExtensionOrigin(origin);
/** 兩個介面共用的來源檢查：沒有 Origin、chrome-extension、或本機同源頁面；其他網站一律拒絕 */
export const isAllowedRequest = (headers) => isAllowedOrigin(headers.origin) || isSameOriginLocal(headers);
/** 只對 chrome-extension 回 CORS 標頭（同源頁面不需要；其他來源已被拒絕） */
export function corsHeaders(origin, methods = "POST") {
  if (!isExtensionOrigin(origin)) return {};
  return { "access-control-allow-origin": origin, "access-control-allow-methods": methods, "access-control-allow-headers": "content-type, authorization", vary: "origin" };
}
/** 讀本文（字數上限 MAX_BODY_CHARS）→ 物件；超過丟 {status:413}，不是 JSON 物件丟 {status:400} */
export async function readLimitedJson(req, max = MAX_BODY_CHARS) {
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > max) throw Object.assign(new Error("body too large"), { status: 413 }); }
  let body;
  try { body = JSON.parse(raw); } catch { throw Object.assign(new Error("bad json"), { status: 400 }); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw Object.assign(new Error("body must be a JSON object"), { status: 400 });
  return body;
}

export const translatePrompt = (text) => `把下面的文本翻譯成繁體中文（臺灣用語），不要額外解釋。\n\n${text}`;
/** 段落 → 句子（以 . ! ? 後接空白與大寫/引號切開；縮寫如 e.g. 不切） */
export function splitSentences(text) {
  const out = String(text).trim().split(/(?<=[.!?]["')\]]?)\s+(?=["'(\[]?[A-Z0-9])/).map((x) => x.trim()).filter(Boolean);
  const merged = [];
  for (const s of out) {
    if (merged.length && /\b(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|Fig|No)\.$/i.test(merged[merged.length - 1])) merged[merged.length - 1] += " " + s;
    else merged.push(s);
  }
  return merged;
}
/** 輸出 token 上限：英文等按詞數（中文約 2–3 token/詞）；日文/韓文等沒有空白的文字按字數 */
export function maxTokensFor(text) {
  const t = String(text);
  const words = t.split(/\s+/).filter(Boolean).length;
  const cjk = (t.match(/[\u3040-\u30ff\uac00-\ud7af\u3400-\u9fff]/g) || []).length;
  return Math.min(1024, 40 + Math.max(words * 4, cjk * 2));
}
/** 模型偶爾在譯文後面多寫一段：只取第一段，去掉引號 */
export const firstParagraph = (s) => String(s || "").trim().split(/\n\s*\n/)[0].trim().replace(/^["「『]+|["」』]+$/g, "").trim();
export const isKnownModel = (m) => LOCAL_MODELS.some((x) => x.file === m);
/** temperature：0–2 的數字，否則用預設 0.7 */
export const pickTemperature = (t) => (typeof t === "number" && t >= 0 && t <= 2 ? t : DEFAULT_TEMPERATURE);
/** 送給 llama-server 的本文（HY-MT 官方建議引數） */
export function llamaBody(sentence, temperature = DEFAULT_TEMPERATURE) {
  // max_tokens 依長度設上限（中文約 2–3 token/英文字），避免偶發的無限輸出拉長 P90
  return { messages: [{ role: "user", content: translatePrompt(sentence) }], top_k: 20, top_p: 0.6, repeat_penalty: 1.05, temperature,
    max_tokens: maxTokensFor(sentence), cache_prompt: true };
}
/** 驗證要翻的文字：1–2000 字，否則丟 {status:400} */
export function checkText(text) {
  const t = String(text || "").trim();
  if (!t || t.length > MAX_CHARS) throw Object.assign(new Error(`text 必須是 1–${MAX_CHARS} 字`), { status: 400, code: "invalid_text" });
  return t;
}

/** 翻譯引擎：{ port, modelPath(file), createLlamaImpl?, fetchImpl?, mock? } */
export function createExtEngine({ port, modelPath, createLlamaImpl = createLlama, fetchImpl = (...a) => fetch(...a), mock = !!process.env.TRANSLATE_MOCK, timeoutMs = 60000 }) {
  let extModel = "";
  const extLlama = createLlamaImpl({ port, model: () => modelPath(extModel), args: EXT_LLAMA_ARGS });

  function ensure(model) {
    extModel = model;
    return mock ? Promise.resolve("mock") : extLlama.ensure();
  }

  async function translateOne(base, sentence, temperature) {
    if (mock) return { text: "【譯】" + sentence, usage: null };
    let r;
    try {
      r = await fetchImpl(base + "/v1/chat/completions", {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify(llamaBody(sentence, temperature)),
      });
    } catch (e) {
      if (e.name === "TimeoutError" || e.name === "AbortError") throw Object.assign(new Error("本地模型逾時"), { status: 504, code: "timeout" });
      throw Object.assign(new Error("本地模型連線失敗：" + e.message), { status: 502, code: "upstream_error" });
    }
    if (!r.ok) throw Object.assign(new Error(`本地模型 ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`), { status: 502, code: "upstream_error" });
    const j = await r.json();
    const out = firstParagraph(j.choices?.[0]?.message?.content);
    if (!out) throw Object.assign(new Error("本地模型回傳空白"), { status: 502, code: "empty_output" });
    return { text: toTaiwan(out), usage: j.usage || null };
  }

  /** 各句的翻譯 promise（依原順序）；串流時可逐句送出 */
  async function translateParts({ text, model, temperature, split = true }) {
    const base = await ensure(model).catch((e) => { throw Object.assign(new Error(e.message), { status: 502, code: "model_unavailable" }); });
    const sentences = split ? splitSentences(text) : [text];
    const parts = sentences.map((s) => translateOne(base, s, pickTemperature(temperature)));
    parts.forEach((p) => p.catch(() => {})); // 由呼叫端處理；避免未處理的 rejection
    return parts;
  }

  /** { text, model, sourceLang?, temperature?, split? } → { text, usage } */
  async function translate(opts) {
    const done = await Promise.all(await translateParts(opts));
    return { text: done.map((d) => d.text).join(""), usage: sumUsage(done.map((d) => d.usage)) };
  }

  return { translate, translateParts, warm: ensure, stop: () => extLlama.stop() };
}
/** 合計 llama-server 回傳的 usage；任一缺少就回 null */
export function sumUsage(list) {
  if (!list.length || list.some((u) => !u)) return null;
  const prompt = list.reduce((a, u) => a + (u.prompt_tokens || 0), 0), completion = list.reduce((a, u) => a + (u.completion_tokens || 0), 0);
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

/** 【已棄用】POST /api/ext/translate：舊版擴充功能用；handle(req, res): boolean（是否處理了） */
export function createLegacyExtRoute({ engine, log = (...a) => console.log(...a) }) {
  function send(res, code, origin, body) {
    res.writeHead(code, { "content-type": "application/json", ...corsHeaders(origin) });
    res.end(body === undefined ? "" : JSON.stringify(body));
  }

  async function run(req, res, origin) {
    let body;
    try { body = await readLimitedJson(req); } catch (e) { return send(res, e.status || 400, origin, { error: e.message }); }
    if (body.warm && isKnownModel(body.model)) { // 預先載入模型（擴充功能啟動或切換設定時呼叫）
      try { await engine.warm(body.model); return send(res, 200, origin, { ready: true, model: body.model }); }
      catch (e) { return send(res, 502, origin, { error: e.message }); }
    }
    let text;
    try { text = checkText(body.text); } catch (e) { return send(res, 400, origin, { error: e.message }); }
    if (!isKnownModel(body.model)) return send(res, 400, origin, { error: "未知的模型：" + body.model });
    const t0 = Date.now();
    try {
      const out = await engine.translate({ text, model: body.model, sourceLang: body.lang, temperature: body.temperature, split: body.split !== false });
      const ms = Date.now() - t0;
      log(`[ext] 翻譯 ${text.length} 字 ${ms} ms（${body.model}）`);
      send(res, 200, origin, { text: out.text, ms, model: body.model });
    } catch (e) {
      log(`[ext] 翻譯失敗：${e.message}`);
      send(res, 502, origin, { error: e.message });
    }
  }

  function handle(req, res) {
    if (!req.url.startsWith(ROUTE)) return false;
    const origin = req.headers.origin;
    if (!isAllowedRequest(req.headers)) { send(res, 403, null, { error: "forbidden origin" }); return true; }
    if (req.method === "OPTIONS") { send(res, isExtensionOrigin(origin) ? 204 : 403, origin); return true; }
    if (req.method !== "POST") { send(res, 405, origin, { error: "POST only" }); return true; }
    run(req, res, origin).catch((e) => { if (!res.headersSent) send(res, 500, origin, { error: String(e.message || e) }); });
    return true;
  }
  return { handle };
}

/** 相容舊介面：{ port, modelPath, ... } → { handle, stop, engine } */
export function createExtTranslate({ log, ...opts }) {
  const engine = createExtEngine(opts);
  const legacy = createLegacyExtRoute({ engine, log });
  return { handle: legacy.handle, stop: engine.stop, engine };
}
