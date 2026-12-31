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
async function readChat(r, onDelta) {
  if (!r.body || !/event-stream/.test(r.headers?.get?.("content-type") || "")) {
    const j = await r.json();
    return String(j.choices?.[0]?.message?.content || "");
  }
  const dec = new TextDecoder();
  let buf = "",
    text = "";
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let k;
    while ((k = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, k).trim();
      buf = buf.slice(k + 1);
      if (!line.startsWith("data:")) continue;
      const d = line.slice(5).trim();
      if (d === "[DONE]") return text;
      try {
        const piece = JSON.parse(d).choices?.[0]?.delta?.content;
        if (piece) {
          text += piece;
          onDelta?.(text);
        }
      } catch {}
    }
  }
  return text;
}
const usesReasoningEffort = (m) => /^(gpt-[5-9]|o\d)/i.test(m);

export function createTranslator({
  getConfig,
  fetchImpl = (...a) => fetch(...a),
  AnthropicCls = Anthropic,
  log = (...a) => console.log(...a),
  concurrency = 4,
  backoff = (n) => Math.min(30000, 1000 * 2 ** n),
  mockMs = 300,
  mock = !!process.env.TRANSLATE_MOCK,
  timeoutMs = 20000,
  ensureLocal = null,
} = {}) {
  const noEffort = new Set();
  let claude = null,
    claudeKey = "";

  async function openaiCompatible({ baseUrl, key, model, label, allowEffort }, en, ctx, onPartial) {
    const req = (withEffort) =>
      postChat({
        baseUrl,
        key,
        fetchImpl,
        timeoutMs,
        body: {
          model,
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: userPrompt(en, ctx) },
          ],
          stream: true,
          ...(withEffort ? { reasoning_effort: "none" } : {}),
        },
      });
    const want = allowEffort && usesReasoningEffort(model) && !noEffort.has(model);
    let r = await req(want);
    if (want && r.status === 400) {
      noEffort.add(model);
      r = await req(false);
    }
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      throw Object.assign(new Error(redactKey(`${label} ${r.status}: ${t.slice(0, 200)}`, key)), {
        status: r.status,
      });
    }
    const out = clean(await readChat(r, onPartial && ((t) => onPartial(clean(t)))));
    if (!out) throw new Error(`${label} 回傳空白`);
    return out;
  }
  const openai = (cfg, en, ctx, onPartial) =>
    openaiCompatible(
      {
        baseUrl: OPENAI_BASE_URL,
        key: cfg.openaiKey,
        model: cfg.openaiModel,
        label: "OpenAI",
        allowEffort: true,
      },
      en,
      ctx,
      onPartial,
    );
  const custom = (cfg, en, ctx, onPartial) =>
    openaiCompatible(
      {
        baseUrl: cfg.customBaseUrl,
        key: cfg.customKey,
        model: cfg.customModel,
        label: "自訂服務",
        allowEffort: false,
      },
      en,
      ctx,
      onPartial,
    );
  async function anthropic(cfg, en, ctx) {
    if (!claude || claudeKey !== cfg.anthropicKey) {
      claude = new AnthropicCls({ apiKey: cfg.anthropicKey, timeout: timeoutMs, maxRetries: 0 });
      claudeKey = cfg.anthropicKey;
    }
    const msg = await claude.messages.create({
      model: cfg.claudeModel,
      max_tokens: 1024,
      system: SYSTEM,
      messages: [{ role: "user", content: userPrompt(en, ctx) }],
      output_config: { effort: "low" },
      thinking: { type: "disabled" },
    });
    if (msg.stop_reason === "refusal") throw new Error("Claude 拒絕翻譯");
    const out = clean(
      (msg.content || [])
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join(""),
    );
    if (!out) throw new Error(`Claude 回傳空白（${msg.stop_reason}）`);
    return out;
  }
  async function local(cfg, en, onPartial) {
    if (!ensureLocal) throw new Error("本地模型未設定");
    const base = await ensureLocal();
    const r = await fetchImpl(base + "/v1/chat/completions", {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [
          { role: "user", content: `把下面的文本翻譯成繁體中文（臺灣用語），不要額外解釋。\n\n${en}` },
        ],
        top_k: 20,
        top_p: 0.6,
        repeat_penalty: 1.05,
        temperature: 0.7,
        max_tokens: 256,
        stream: true,
      }),
    });
    if (!r.ok) throw new Error(`本地模型 ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`);
    const first = (t) => clean(String(t || "").split(/\n\s*\n/)[0]);
    const out = first(
      await readChat(
        r,
        onPartial &&
          ((t) => {
            const p = first(t);
            if (p) onPartial(toTW(p));
          }),
      ),
    );
    if (!out) throw new Error("本地模型回傳空白");
    return toTW(out);
  }
  async function translateOne(en, ctx = [], onPartial) {
    if (mock) {
      await new Promise((r) => setTimeout(r, mockMs / 2));
      onPartial?.("【譯】");
      await new Promise((r) => setTimeout(r, mockMs / 2));
      return "【譯】" + en;
    }
    const cfg = getConfig();
    if (cfg.provider === "local") return local(cfg, en, onPartial);
    if (cfg.provider === "custom") {
      if (!cfg.customBaseUrl || !cfg.customModel)
        throw Object.assign(new Error("自訂服務未設定網址或模型"), { noKey: true });
      return custom(cfg, en, ctx, onPartial);
    }
    if (cfg.provider === "claude") {
      if (!cfg.anthropicKey) throw Object.assign(new Error("沒有 Anthropic API key"), { noKey: true });
      return anthropic(cfg, en, ctx);
    }
    if (!cfg.openaiKey) throw Object.assign(new Error("沒有 OpenAI API key"), { noKey: true });
    return openai(cfg, en, ctx, onPartial);
  }

  function engineLabel() {
    if (mock) return "mock";
    const cfg = getConfig();
    return cfg.provider === "local"
      ? cfg.localModel
      : cfg.provider === "custom"
        ? "custom:" + cfg.customModel
        : cfg.provider;
  }

  const queue = [],
    keys = new Set();
  let active = 0,
    timer = null,
    lastError = "";
  function enqueue(job) {
    if (!job.en?.trim() || keys.has(job.key)) return false;
    keys.add(job.key);
    queue.push({ tries: 0, notBefore: 0, ...job, t0: Date.now() });
    pump();
    return true;
  }
  function pump() {
    clearTimeout(timer);
    timer = null;
    const now = Date.now();
    while (active < concurrency) {
      const k = queue.findIndex((j) => j.notBefore <= now);
      if (k < 0) break;
      run(queue.splice(k, 1)[0]);
    }
    if (queue.length) {
      const next = Math.min(...queue.map((j) => j.notBefore));
      timer = setTimeout(pump, Math.max(50, next - now));
    }
  }
  async function run(job) {
    active++;
    const startedAt = Date.now();
    try {
      const zh = await translateOne(
        job.en,
        job.ctx,
        job.onPartial &&
          ((text) => {
            try {
              job.onPartial(text);
            } catch {}
          }),
      );
      const ms = Date.now() - startedAt;
      keys.delete(job.key);
      lastError = "";
      log(`[zh] ${job.key} ${engineLabel()} ${ms} ms（排隊+重試共 ${Date.now() - job.t0} ms）`);
      try {
        await job.onDone(zh, ms);
      } catch (e) {
        log("[zh] 存檔失敗", e.message);
      }
    } catch (e) {
      lastError = e.message;
      const first = job.tries === 0;
      job.notBefore = Date.now() + (e.noKey ? 5000 : backoff(job.tries));
      job.tries++;
      if (!e.noKey || first) log(`[zh] ${job.key} 失敗（第 ${job.tries} 次），稍後重試：${e.message}`);
      queue.push(job);
    }
    active--;
    pump();
  }
  return {
    translateOne,
    enqueue,
    kick() {
      for (const j of queue) j.notBefore = 0;
      pump();
    },
    pending: (prefix = "") => [...keys].filter((k) => k.startsWith(prefix)).length,
    get lastError() {
      return lastError;
    },
    get busy() {
      return active + queue.filter((j) => j.notBefore <= Date.now()).length;
    },
  };
}
