import { getKey } from "./common.js";
import { t } from "./i18n.js";
const API = "https://api.openai.com/v1";
export const TRANSCRIBE_MODEL = "gpt-live-transcribe";
export const TRANSLATE_MODEL = "gpt-6-luna";

async function err(r) {
  const j = await r.json().catch(() => ({}));
  const e = new Error(j.error?.message || `HTTP ${r.status}`);
  e.status = r.status;
  return e;
}

export async function createTranscriptionSecret() {
  const key = getKey();
  if (!key) throw Object.assign(new Error(t("mic.noKeyW")), { name: "NoKey" });
  const r = await fetch(`${API}/realtime/client_secrets`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      expires_after: { anchor: "created_at", seconds: 600 },
      session: {
        type: "transcription",
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24000 },
            transcription:
              localStorage.lang === "auto"
                ? { model: TRANSCRIBE_MODEL, prompt: "A university lecture." }
                : { model: TRANSCRIBE_MODEL, languages: ["en"], prompt: "A university lecture in English." },
            turn_detection: null,
            noise_reduction: { type: "far_field" },
          },
        },
      },
    }),
  });
  if (!r.ok) throw await err(r);
  return (await r.json()).value;
}

let noEffort = false;
const SYS =
  "你是專業口譯。把使用者給的英文課堂句子翻成自然、精確的繁體中文（台灣用語）。專有名詞可在括號保留英文。只輸出譯文，不要解釋。";
export async function translate(en, context = "") {
  const key = getKey();
  if (!key) throw Object.assign(new Error(t("mic.noKeyW")), { name: "NoKey" });
  const body = (effort) =>
    JSON.stringify({
      model: TRANSLATE_MODEL,
      ...(effort ? { reasoning_effort: "none" } : {}),
      messages: [
        { role: "system", content: SYS },
        { role: "user", content: (context ? `（前文，僅供參考，不要翻譯：${context}）\n\n` : "") + en },
      ],
    });
  const call = (effort) =>
    fetch(`${API}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: body(effort),
    });
  let r = await call(!noEffort);
  if (r.status === 400 && !noEffort) {
    noEffort = true;
    r = await call(false);
  }
  if (!r.ok) throw await err(r);
  return ((await r.json()).choices?.[0]?.message?.content || "").trim();
}

export async function checkKey(key) {
  const r = await fetch(`${API}/models/${TRANSLATE_MODEL}`, { headers: { Authorization: `Bearer ${key}` } });
  if (!r.ok) throw await err(r);
  return true;
}
