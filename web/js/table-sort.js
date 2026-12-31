export const collator = new Intl.Collator("zh-Hant-TW", { numeric: true, sensitivity: "base" });

export function sortValueOf(column, row) {
  const raw = column.sortValue ? column.sortValue(row) : row?.[column.key];
  if (raw === null || raw === undefined || raw === "") return null;
  if (column.type === "number") {
    const n = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  return String(raw);
}

export function compareValues(a, b, type, sign = 1) {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  const diff = type === "number" ? a - b : collator.compare(a, b);
  return sign * Math.sign(diff);
}

export function sortRows(rows, column, order = "asc") {
  const sign = order === "desc" ? -1 : 1;
  const keyed = rows.map((row, index) => ({ row, index, value: sortValueOf(column, row) }));
  keyed.sort((x, y) => compareValues(x.value, y.value, column.type, sign) || x.index - y.index);
  return keyed.map((k) => k.row);
}

export function nextSort(current, column) {
  if (current?.key === column.key)
    return { key: column.key, order: current.order === "asc" ? "desc" : "asc" };
  return { key: column.key, order: column.type === "number" ? "desc" : "asc" };
}
