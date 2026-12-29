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
