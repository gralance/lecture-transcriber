// 表格排序（純邏輯，沒有 DOM）：伺服器 /api/sessions?sort= 與兩個版本首頁的表格共用。
// lib/、public/、web/js/ 各一份，內容必須完全相同（test/shared-copies.test.mjs 會檢查）。
//   - 文字用 Intl.Collator("zh-Hant-TW")（中文依台灣習慣、英文不分大小寫、「第 2 週」< 「第 10 週」）
//   - 數字（時長、日期時間戳）用數值比較
//   - 穩定排序：值相同時保持原本順序
//   - 空值不論遞增遞減一律排在最後

export const collator = new Intl.Collator("zh-Hant-TW", { numeric: true, sensitivity: "base" });

/** column: { key, type: "text" | "number", sortValue?(row) } → 正規化後的排序值；空值回傳 null */
export function sortValueOf(column, row) {
  const raw = column.sortValue ? column.sortValue(row) : row?.[column.key];
  if (raw === null || raw === undefined || raw === "") return null;
  if (column.type === "number") {
    const n = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return String(raw);
}

/** 比較兩個正規化後的值；sign = 1 遞增、-1 遞減（空值永遠在最後，不受 sign 影響） */
export function compareValues(a, b, type, sign = 1) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const diff = type === "number" ? a - b : collator.compare(a, b);
  return sign * Math.sign(diff);
}

/** 回傳排好序的新陣列（不改動 rows）。order: "asc" | "desc" */
export function sortRows(rows, column, order = "asc") {
  const sign = order === "desc" ? -1 : 1;
  const keyed = rows.map((row, index) => ({ row, index, value: sortValueOf(column, row) }));
  keyed.sort((x, y) => compareValues(x.value, y.value, column.type, sign) || x.index - y.index);
  return keyed.map((k) => k.row);
}

/** 點同一欄 → 反向；點新的一欄 → 文字預設遞增、數字（時長 / 日期）預設遞減（新的在前） */
export function nextSort(current, column) {
  if (current?.key === column.key) return { key: column.key, order: current.order === "asc" ? "desc" : "asc" };
  return { key: column.key, order: column.type === "number" ? "desc" : "asc" };
}
