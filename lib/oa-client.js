export const OPENAI_BASE_URL = "https://api.openai.com/v1";

export function normalizeBaseUrl(url) {
  const s = String(url || "").trim();
  if (!s) return "";
  let u;
  try {
    u = new URL(s);
  } catch {
    return "";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "";
  if (u.username || u.password) return "";
  return u.href.replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
}
export function redactKey(text, key) {
  let s = String(text ?? "");
  if (key && key.length >= 4) s = s.split(key).join("***");
  return s.replace(/\b(sk-[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{8,}/g, "$1***");
}
export const keyTail = (key) => (key ? String(key).slice(-4) : "");
const authHeaders = (key) => (key ? { authorization: `Bearer ${key}` } : {});

export function postChat({ baseUrl, key, body, fetchImpl = fetch, timeoutMs = 20000 }) {
  return fetchImpl(baseUrl + "/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "content-type": "application/json", ...authHeaders(key) },
    body: JSON.stringify(body),
  });
}

export async function testConnection({ baseUrl, key = "", fetchImpl = fetch, timeoutMs = 5000 }) {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) return { ok: false, error: "網址必須是 http:// 或 https://" };
  try {
    const r = await fetchImpl(base + "/models", {
      headers: authHeaders(key),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok)
      return {
        ok: false,
        error: redactKey(`HTTP ${r.status}: ${(await r.text().catch(() => "")).slice(0, 200)}`, key),
      };
    const j = await r.json().catch(() => ({}));
    const models = (Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : [])
      .map((m) => m?.id || m?.name)
      .filter((x) => typeof x === "string");
    return { ok: true, models };
  } catch (e) {
    return { ok: false, error: redactKey(e.name === "TimeoutError" ? "連線逾時" : e.message, key) };
  }
}
