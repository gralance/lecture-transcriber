// FastTranslate 擴充功能專用：POST /api/ext/translate {text, model} → {text, ms, model}；{model, warm:true} → 只預先載入
// - 只接受 chrome-extension:// 來源（或沒有 Origin 的本機工具，例如 curl）；伺服器本身只綁 127.0.0.1
// - 用獨立的 llama-server（PORT+3，4 個 slot、flash attention、continuous batching），載入後一直保持就緒
//   （與課堂即時翻譯分開：選取翻譯不會和上課字幕排隊）
// - 段落按句子拆開、同時翻譯（每句附上整段當上下文），全部完成後依序接起來
// log 標籤：[ext]
import { createLlama } from "./llama.js";
import { toTaiwan } from "./translate.js";
import { LOCAL_MODELS } from "./config.js";

const ROUTE = "/api/ext/translate";
const EXT_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
const MAX_CHARS = 2000;
const SLOTS = 4;
// 每個 slot 2048 context；-fa on 省記憶體也較快；cache_prompt 讓同一段的上下文前綴可重用
export const EXT_LLAMA_ARGS = ["-np", String(SLOTS), "-c", String(2048 * SLOTS), "-fa", "on", "-cb"];

export const isAllowedOrigin = (origin) => !origin || EXT_ORIGIN.test(origin);
export const translatePrompt = (text) => `把下面的文本翻譯成繁體中文（臺灣用語），不要額外解釋。\n\n${text}`;
// HY-MT 官方的「上下文翻譯」模板：上文只當參考，不翻譯
export const contextPrompt = (context, text) => `${context}\n參考上面的信息，把下面的文本翻譯成繁體中文（臺灣用語），注意不需要翻譯上文，也不要額外解釋：\n${text}`;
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
/** 模型偶爾在譯文後面多寫一段：只取第一段，去掉引號 */
export const firstParagraph = (s) => String(s || "").trim().split(/\n\s*\n/)[0].trim().replace(/^["「『]+|["」』]+$/g, "").trim();

/** { port, modelPath(file), createLlamaImpl?, fetchImpl? } → handle(req, res): boolean（是否處理了） */
export function createExtTranslate({ port, modelPath, createLlamaImpl = createLlama, fetchImpl = (...a) => fetch(...a), log = (...a) => console.log(...a) }) {
  let extModel = "";
  const extLlama = createLlamaImpl({ port, model: () => modelPath(extModel), args: EXT_LLAMA_ARGS });
  const knownModel = (m) => LOCAL_MODELS.some((x) => x.file === m);

  function serverFor(model) {
    extModel = model;
    return extLlama.ensure();
  }

  async function translateOne(base, content, words) {
    const r = await fetchImpl(base + "/v1/chat/completions", {
      method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(60000),
      // max_tokens 依長度設上限（中文約 2–3 token/英文字），避免偶發的無限輸出拉長 P90
      body: JSON.stringify({ messages: [{ role: "user", content }], top_k: 20, top_p: 0.6, repeat_penalty: 1.05, temperature: 0.7,
        max_tokens: Math.min(1024, 40 + words * 4), cache_prompt: true }),
    });
    if (!r.ok) throw new Error(`本地模型 ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
    const out = firstParagraph((await r.json()).choices?.[0]?.message?.content);
    if (!out) throw new Error("本地模型回傳空白");
    return toTaiwan(out);
  }

  /** split=true：多句時按句子並行（每句附整段上下文），否則整段一次 */
  async function translate(text, model, split = true) {
    const base = await serverFor(model);
    const sentences = split ? splitSentences(text) : [text];
    const count = (s) => s.split(/\s+/).length;
    if (sentences.length < 2) return translateOne(base, translatePrompt(text), count(text));
    const parts = await Promise.all(sentences.map((s) => translateOne(base, contextPrompt(text, s), count(s))));
    return parts.join("");
  }

  function send(res, code, origin, body) {
    const h = { "content-type": "application/json" };
    if (origin) Object.assign(h, { "access-control-allow-origin": origin, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", vary: "origin" });
    res.writeHead(code, h);
    res.end(body === undefined ? "" : JSON.stringify(body));
  }

  async function run(req, res, origin) {
    let raw = "";
    for await (const c of req) raw += c;
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, origin, { error: "bad json" }); }
    if (body.warm && knownModel(body.model)) { // 預先載入模型（擴充功能啟動或切換設定時呼叫）
      try { await serverFor(body.model); return send(res, 200, origin, { ready: true, model: body.model }); }
      catch (e) { return send(res, 502, origin, { error: e.message }); }
    }
    const text = String(body.text || "").trim();
    if (!text || text.length > MAX_CHARS) return send(res, 400, origin, { error: "text 必須是 1–2000 字" });
    if (!knownModel(body.model)) return send(res, 400, origin, { error: "未知的模型：" + body.model });
    const t0 = Date.now();
    try {
      const out = await translate(text, body.model, body.split !== false);
      const ms = Date.now() - t0;
      log(`[ext] 翻譯 ${text.length} 字 ${ms} ms（${body.model}）`);
      send(res, 200, origin, { text: out, ms, model: body.model });
    } catch (e) {
      log(`[ext] 翻譯失敗：${e.message}`);
      send(res, 502, origin, { error: e.message });
    }
  }

  function handle(req, res) {
    if (!req.url.startsWith(ROUTE)) return false;
    const origin = req.headers.origin;
    if (!isAllowedOrigin(origin)) { send(res, 403, null, { error: "forbidden origin" }); return true; }
    if (req.method === "OPTIONS") { send(res, 204, origin); return true; }
    if (req.method !== "POST") { send(res, 405, origin, { error: "POST only" }); return true; }
    run(req, res, origin).catch((e) => { if (!res.headersSent) send(res, 500, origin, { error: String(e.message || e) }); });
    return true;
  }

  return { handle, stop: () => extLlama.stop() };
}
