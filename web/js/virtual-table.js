import { sortRows, nextSort } from "./table-sort.js";

const LOG = "[vt]";
const escapeAttr = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const cellClass = (c) => `${c.className || ""}${c.align === "end" ? " vt-end" : ""}`;
const DEFAULT_ROW_HEIGHT = 44;

export function headerCellHtml(c) {
  if (c.sortable === false)
    return `<div class="vt-th ${cellClass(c)}" role="columnheader">${c.label || ""}</div>`;
  return `<button type="button" class="vt-th ${cellClass(c)}" role="columnheader" data-sort-key="${c.key}">${c.label}<span class="vt-arrow"></span></button>`;
}

export function rowHtml(columns, rowAttrs, row, index, activeIndex) {
  const cells = columns
    .map((c) => {
      const tip = c.tooltip ? ` title="${escapeAttr(c.tooltip(row))}"` : "";
      return `<div class="vt-td ${cellClass(c)}" role="gridcell"${tip}>${c.render(row)}</div>`;
    })
    .join("");
  return `<div class="vt-row${index === activeIndex ? " on" : ""}" role="row" aria-rowindex="${index + 2}" data-index="${index}" ${rowAttrs(row)}>${cells}</div>`;
}

export function visibleRange({ scrollTop, offsetTop, clientHeight, rowHeight, count, overscan }) {
  const top = scrollTop - offsetTop;
  const first = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const last = Math.min(count, Math.ceil((top + clientHeight) / rowHeight) + overscan);
  return [first, last];
}

export function keyTarget(key, active, page, count) {
  const moves = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page };
  if (key in moves) return { move: (active < 0 ? -1 : active) + moves[key] };
  if (key === "Home") return { move: 0 };
  if (key === "End") return { move: count - 1 };
  if (key === "Enter" && active >= 0) return { open: active };
  return null;
}

export function scrollTopFor({ rowTop, rowHeight, headHeight, scrollTop, clientHeight }) {
  if (rowTop - headHeight < scrollTop) return rowTop - headHeight;
  if (rowTop + rowHeight > scrollTop + clientHeight) return rowTop + rowHeight - clientHeight;
  return null;
}

const arrowFor = (on, order) => (on ? (order === "asc" ? " ▲" : " ▼") : "");
const ariaSortFor = (on, order) => (on ? (order === "asc" ? "ascending" : "descending") : "none");

function updateSortIndicators(V) {
  for (const th of V.head.querySelectorAll("[data-sort-key]")) {
    const on = th.dataset.sortKey === V.sort.key;
    th.setAttribute("aria-sort", ariaSortFor(on, V.sort.order));
    th.querySelector(".vt-arrow").textContent = arrowFor(on, V.sort.order);
  }
}

const columnOf = (V, key) => V.columns.find((c) => c.key === key);

function applySort(V) {
  const t0 = performance.now();
  const column = columnOf(V, V.sort.key);
  V.rows = column ? sortRows(V.sourceRows, column, V.sort.order) : V.sourceRows.slice();
  V.timings.sortMs = performance.now() - t0;
  if (V.rows.length > 2000)
    console.debug(
      `${LOG} 排序 ${V.sort.key} ${V.sort.order}：${V.rows.length} 筆 ${V.timings.sortMs.toFixed(1)} ms`,
    );
}

function setRows(V, newRows) {
  V.sourceRows = newRows;
  applySort(V);
  if (V.activeIndex >= V.rows.length) V.activeIndex = V.rows.length - 1;
  render(V, true);
}

function measureRowHeight(V) {
  const v = parseFloat(getComputedStyle(V.root).getPropertyValue("--vt-row-h"));
  V.rowHeight = v > 0 ? v : DEFAULT_ROW_HEIGHT;
}

function renderEmpty(V) {
  const { rows, emptyHtml } = V;
  V.empty.hidden = rows.length > 0;
  V.empty.innerHTML = rows.length ? "" : typeof emptyHtml === "function" ? emptyHtml() : emptyHtml;
}

function render(V, force = false) {
  const t0 = performance.now();
  renderEmpty(V);
  V.body.style.height = V.rows.length * V.rowHeight + "px";
  const [first, last] = visibleRange({
    scrollTop: V.root.scrollTop,
    offsetTop: V.body.offsetTop,
    clientHeight: V.root.clientHeight,
    rowHeight: V.rowHeight,
    count: V.rows.length,
    overscan: V.overscan,
  });
  const range = `${first}-${last}`;
  if (!force && range === V.renderedRange) return;
  V.renderedRange = range;
  V.win.style.transform = `translateY(${first * V.rowHeight}px)`;
  let html = "";
  for (let i = first; i < last; i++) html += rowHtml(V.columns, V.rowAttrs, V.rows[i], i, V.activeIndex);
  V.win.innerHTML = html;
  V.timings.renderMs = performance.now() - t0;
}

function scheduleRender(V) {
  if (V.frame) return;
  V.frame = requestAnimationFrame(() => {
    V.frame = 0;
    render(V);
  });
}

function moveActive(V, index) {
  if (!V.rows.length) return;
  V.activeIndex = Math.max(0, Math.min(V.rows.length - 1, index));
  const top = scrollTopFor({
    rowTop: V.body.offsetTop + V.activeIndex * V.rowHeight,
    rowHeight: V.rowHeight,
    headHeight: V.head.offsetHeight,
    scrollTop: V.root.scrollTop,
    clientHeight: V.root.clientHeight,
  });
  if (top !== null) V.root.scrollTop = top;
  render(V, true);
}

function onKey(V, e) {
  if (e.target !== V.root) return;
  const page = Math.max(1, Math.floor(V.root.clientHeight / V.rowHeight) - 1);
  const t = keyTarget(e.key, V.activeIndex, page, V.rows.length);
  if (!t) return;
  if ("move" in t) moveActive(V, t.move);
  else V.win.querySelector(`[data-index="${t.open}"]`)?.click();
  e.preventDefault();
}

function onHeadClick(V, e) {
  const th = e.target.closest("[data-sort-key]");
  if (!th) return;
  V.sort = nextSort(V.sort, columnOf(V, th.dataset.sortKey));
  saveSort(V.storageKey, V.sort);
  updateSortIndicators(V);
  applySort(V);
  V.root.scrollTop = 0;
  render(V, true);
}

function buildDom(root, headerColumns) {
  root.classList.add("vt");
  root.setAttribute("role", "grid");
  root.tabIndex = 0;
  root.style.setProperty("--vt-cols", headerColumns.map((c) => c.width || "1fr").join(" "));
  root.innerHTML =
    `<div class="vt-head" role="row">${headerColumns.map(headerCellHtml).join("")}</div>` +
    `<div class="vt-body" role="rowgroup"><div class="vt-window"></div></div><div class="vt-empty" hidden></div>`;
  const q = (sel) => root.querySelector(sel);
  return { head: q(".vt-head"), body: q(".vt-body"), win: q(".vt-window"), empty: q(".vt-empty") };
}

function tableState(root, options) {
  const { columns, storageKey, defaultSort, rowAttrs = () => "", emptyHtml = "", overscan = 8 } = options;
  return {
    root,
    columns,
    storageKey,
    rowAttrs,
    emptyHtml,
    overscan,
    sort: loadSort(storageKey, columns, defaultSort),
    sourceRows: [],
    rows: [],
    rowHeight: DEFAULT_ROW_HEIGHT,
    activeIndex: -1,
    renderedRange: "",
    frame: 0,
    timings: { sortMs: 0, renderMs: 0 },
  };
}

export function createVirtualTable(root, options) {
  const V = tableState(root, options);
  Object.assign(
    V,
    buildDom(
      root,
      V.columns.filter((c) => c.header !== false),
    ),
  );
  updateSortIndicators(V);
  V.head.addEventListener("click", (e) => onHeadClick(V, e));
  root.addEventListener("scroll", () => scheduleRender(V), { passive: true });
  new ResizeObserver(() => {
    measureRowHeight(V);
    render(V, true);
  }).observe(root);
  measureRowHeight(V);
  root.addEventListener("keydown", (e) => onKey(V, e));
  return {
    setRows: (rows) => setRows(V, rows),
    getSort: () => ({ ...V.sort }),
    rowAt: (i) => V.rows[i],
    timings: V.timings,
  };
}

function loadSort(storageKey, columns, fallback) {
  try {
    const s = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (
      s &&
      columns.some((c) => c.key === s.key && c.sortable !== false) &&
      (s.order === "asc" || s.order === "desc")
    )
      return s;
  } catch {}
  return { ...fallback };
}
function saveSort(storageKey, sort) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(sort));
  } catch {}
}
