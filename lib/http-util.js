import path from "node:path";

export function parseByteRange(header, size) {
  const m = String(header || "").match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  let start, end;
  if (!m[1]) {
    start = Math.max(0, size - +m[2]);
    end = size - 1;
  } else {
    start = +m[1];
    end = m[2] ? Math.min(+m[2], size - 1) : size - 1;
  }
  if (start >= size || start > end) return { invalid: true };
  return { start, end };
}

export function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function isLoopbackHost(host) {
  const h = String(host || "")
    .toLowerCase()
    .replace(/:\d+$/, "");
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

export function isSameOriginLocal(headers) {
  if (!isLoopbackHost(headers.host)) return false;
  const origin = headers.origin;
  if (!origin) return true;
  try {
    const o = new URL(origin);
    return (
      (o.protocol === "http:" || o.protocol === "https:") && o.host === String(headers.host).toLowerCase()
    );
  } catch {
    return false;
  }
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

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
  try {
    body = JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad json");
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new HttpError(400, "body must be a JSON object");
  return body;
}

export const APP_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'; connect-src 'self'; worker-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
export const EXPORT_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; sandbox allow-scripts allow-modals; frame-ancestors 'none'";
export const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};
