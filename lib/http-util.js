// HTTP 小工具（純邏輯，可單元測試）
import path from "node:path";

/**
 * 解析 Range 標頭（只支援單一區段 bytes=a-b / bytes=a- / bytes=-n）。
 * 回傳 null（沒有 Range，回整個檔）、{ start, end }，或 { invalid: true }（應回 416）。
 */
export function parseByteRange(header, size) {
  const m = String(header || "").match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  let start, end;
  if (!m[1]) { start = Math.max(0, size - +m[2]); end = size - 1; } // 最後 n 個位元組
  else { start = +m[1]; end = m[2] ? Math.min(+m[2], size - 1) : size - 1; }
  if (start >= size || start > end) return { invalid: true };
  return { start, end };
}

/** child 是否在 parent 資料夾「裡面」（不含 parent 本身；避免 /public-x 之類的前綴誤判） */
export function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** 主機名稱是否為本機（localhost / 127.0.0.1 / [::1]），可帶 :port */
export function isLoopbackHost(host) {
  const h = String(host || "").toLowerCase().replace(/:\d+$/, "");
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

/**
 * 請求是否來自本機自己的頁面：
 * - Host 必須是本機名稱（擋 DNS rebinding：惡意網域解析到 127.0.0.1 時 Host 會是該網域）
 * - 有 Origin 時必須和 Host 同源（擋其他網站對本機 API 的跨站 POST / WebSocket）
 * 沒有 Origin 的請求（curl、同源 GET）視為本機工具。
 */
export function isSameOriginLocal(headers) {
  if (!isLoopbackHost(headers.host)) return false;
  const origin = headers.origin;
  if (!origin) return true;
  try { const o = new URL(origin); return (o.protocol === "http:" || o.protocol === "https:") && o.host === String(headers.host).toLowerCase(); }
  catch { return false; }
}

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/** 讀 JSON 請求本文：超過 maxBytes → 413，不是 JSON → 400；空本文 → {} */
export async function readJsonBody(req, maxBytes = 1 << 20) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > maxBytes) throw new HttpError(413, `request body over ${maxBytes} bytes`);
    chunks.push(c);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  let body;
  try { body = JSON.parse(text); } catch { throw new HttpError(400, "bad json"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "body must be a JSON object");
  return body;
}

/** 個人版頁面的 CSP：只載入本機檔案（inline script 一律禁止；連線只到本機 API / WebSocket） */
export const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'; connect-src 'self'; worker-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** 匯出的列印頁（HTML）：沙箱（不同 origin，碰不到 API），只允許它自己的 inline 樣式與 print() */
export const EXPORT_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; sandbox allow-scripts allow-modals; frame-ancestors 'none'";
/** 所有回應共用的安全標頭 */
export const SECURITY_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY" };
