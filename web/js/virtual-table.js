// 可排序、虛擬捲動的表格（首頁課堂清單）。
// public/ 與 web/js/ 各一份，內容必須完全相同（test/shared-copies.test.mjs 會檢查）。
//   - 只畫看得到的列（上下各多畫 overscan 列），固定列高 → 1 萬筆以上也只有幾十個 DOM 節點
//   - 列高由 CSS 變數 --vt-row-h 決定（手機版可以比較高）
//   - 點欄位標題切換遞增 / 遞減（▲▼），穩定排序，排序方式存在 localStorage
//   - 滑鼠滾輪、觸控（iPhone / iPad）用原生捲動；鍵盤：↑↓ PageUp PageDown Home End 選列，Enter 開啟
//   - 點列的動作由頁面自己用事件委派處理（列上有 rowAttrs 回傳的 data-* 屬性）
import { sortRows, nextSort } from "./table-sort.js";

const LOG = "[vt]";
const escapeAttr = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/** 標題與內容用同一組 class（同一個 grid 欄寬、同樣的對齊） */
const cellClass = (c) => `${c.className || ""}${c.align === "end" ? " vt-end" : ""}`;
const DEFAULT_ROW_HEIGHT = 44;

/**
 * root: 空的容器元素（會變成可捲動的表格）
 * options: {
 *   columns: [{ key, label, type: "text"|"number", width, className, sortValue?(row), render(row) → HTML 字串,
 *               tooltip?(row) → 純文字（游標停留時顯示完整內容，長字會被 … 截斷）, align?: "end"（數字靠右）,
 *               sortable?: false, header?: false（不佔欄位，例如手機版才顯示的摘要列） }],
 *   storageKey, defaultSort: { key, order }, rowAttrs(row) → 屬性字串, emptyHtml（字串或回傳字串的函式）, overscan = 8,
 * }
 * 回傳 { setRows(rows), getSort(), timings }
 */
export function createVirtualTable(root, options) {
  const { columns, storageKey, defaultSort, rowAttrs = () => "", emptyHtml = "", overscan = 8 } = options;
  const headerColumns = columns.filter((c) => c.header !== false);
  let sort = loadSort(storageKey, columns, defaultSort);
  let sourceRows = [], rows = [];
  let rowHeight = DEFAULT_ROW_HEIGHT, activeIndex = -1;
  let renderedRange = "", frame = 0;
  const timings = { sortMs: 0, renderMs: 0 };

  root.classList.add("vt");
  root.setAttribute("role", "grid");
  root.tabIndex = 0;
  root.style.setProperty("--vt-cols", headerColumns.map((c) => c.width || "1fr").join(" "));
  root.innerHTML = `<div class="vt-head" role="row">${headerColumns.map(headerCellHtml).join("")}</div>`
    + `<div class="vt-body" role="rowgroup"><div class="vt-window"></div></div><div class="vt-empty" hidden></div>`;
  const head = root.querySelector(".vt-head"), body = root.querySelector(".vt-body");
  const win = root.querySelector(".vt-window"), empty = root.querySelector(".vt-empty");
  updateSortIndicators();

  // ---------- 標題列 ----------
  function headerCellHtml(c) {
    if (c.sortable === false) return `<div class="vt-th ${cellClass(c)}" role="columnheader">${c.label || ""}</div>`;
    return `<button type="button" class="vt-th ${cellClass(c)}" role="columnheader" data-sort-key="${c.key}">${c.label}<span class="vt-arrow"></span></button>`;
  }
  function updateSortIndicators() {
    for (const th of head.querySelectorAll("[data-sort-key]")) {
      const on = th.dataset.sortKey === sort.key;
      th.setAttribute("aria-sort", on ? (sort.order === "asc" ? "ascending" : "descending") : "none");
      th.querySelector(".vt-arrow").textContent = on ? (sort.order === "asc" ? " ▲" : " ▼") : "";
    }
  }
  head.addEventListener("click", (e) => {
    const th = e.target.closest("[data-sort-key]");
    if (!th) return;
    sort = nextSort(sort, columnOf(th.dataset.sortKey));
    saveSort(storageKey, sort);
    updateSortIndicators();
    applySort();
    root.scrollTop = 0;
    render(true);
  });
  const columnOf = (key) => columns.find((c) => c.key === key);

  // ---------- 資料 ----------
  function applySort() {
    const t0 = performance.now();
    const column = columnOf(sort.key);
    rows = column ? sortRows(sourceRows, column, sort.order) : sourceRows.slice();
    timings.sortMs = performance.now() - t0;
    if (rows.length > 2000) console.debug(`${LOG} 排序 ${sort.key} ${sort.order}：${rows.length} 筆 ${timings.sortMs.toFixed(1)} ms`);
  }
  /** 換一批資料（例如重新載入、篩選）：保留捲動位置與排序 */
  function setRows(newRows) {
    sourceRows = newRows;
    applySort();
    if (activeIndex >= rows.length) activeIndex = rows.length - 1;
    render(true);
  }

  // ---------- 畫面：只畫可見範圍 ----------
  function measureRowHeight() {
    const v = parseFloat(getComputedStyle(root).getPropertyValue("--vt-row-h"));
    rowHeight = v > 0 ? v : DEFAULT_ROW_HEIGHT;
  }
  function visibleRange() {
    const top = root.scrollTop - body.offsetTop;
    const first = Math.max(0, Math.floor(top / rowHeight) - overscan);
    const last = Math.min(rows.length, Math.ceil((top + root.clientHeight) / rowHeight) + overscan);
    return [first, last];
  }
  function rowHtml(row, index) {
    const cells = columns.map((c) => {
      const tip = c.tooltip ? ` title="${escapeAttr(c.tooltip(row))}"` : "";
      return `<div class="vt-td ${cellClass(c)}" role="gridcell"${tip}>${c.render(row)}</div>`;
    }).join("");
    return `<div class="vt-row${index === activeIndex ? " on" : ""}" role="row" aria-rowindex="${index + 2}" data-index="${index}" ${rowAttrs(row)}>${cells}</div>`;
  }
  function render(force = false) {
    const t0 = performance.now();
    empty.hidden = rows.length > 0;
    empty.innerHTML = rows.length ? "" : typeof emptyHtml === "function" ? emptyHtml() : emptyHtml;
    body.style.height = rows.length * rowHeight + "px";
    const [first, last] = visibleRange();
    const range = `${first}-${last}`;
    if (!force && range === renderedRange) return;
    renderedRange = range;
    win.style.transform = `translateY(${first * rowHeight}px)`;
    let html = "";
    for (let i = first; i < last; i++) html += rowHtml(rows[i], i);
    win.innerHTML = html;
    timings.renderMs = performance.now() - t0;
  }
  function scheduleRender() {
    if (frame) return;
    frame = requestAnimationFrame(() => { frame = 0; render(); });
  }
  root.addEventListener("scroll", scheduleRender, { passive: true });
  new ResizeObserver(() => { measureRowHeight(); render(true); }).observe(root);
  measureRowHeight();

  // ---------- 鍵盤 ----------
  function scrollToIndex(index) {
    const rowTop = body.offsetTop + index * rowHeight, headHeight = head.offsetHeight;
    if (rowTop - headHeight < root.scrollTop) root.scrollTop = rowTop - headHeight;
    else if (rowTop + rowHeight > root.scrollTop + root.clientHeight) root.scrollTop = rowTop + rowHeight - root.clientHeight;
  }
  function moveActive(index) {
    if (!rows.length) return;
    activeIndex = Math.max(0, Math.min(rows.length - 1, index));
    scrollToIndex(activeIndex);
    render(true);
  }
  root.addEventListener("keydown", (e) => {
    if (e.target !== root) return; // 焦點在列裡的按鈕時，交給按鈕自己處理
    const page = Math.max(1, Math.floor(root.clientHeight / rowHeight) - 1);
    const moves = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page };
    if (e.key in moves) moveActive((activeIndex < 0 ? -1 : activeIndex) + moves[e.key]);
    else if (e.key === "Home") moveActive(0);
    else if (e.key === "End") moveActive(rows.length - 1);
    else if (e.key === "Enter" && activeIndex >= 0) win.querySelector(`[data-index="${activeIndex}"]`)?.click();
    else return;
    e.preventDefault();
  });

  return { setRows, getSort: () => ({ ...sort }), rowAt: (index) => rows[index], timings };
}

function loadSort(storageKey, columns, fallback) {
  try {
    const s = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (s && columns.some((c) => c.key === s.key && c.sortable !== false) && (s.order === "asc" || s.order === "desc")) return s;
  } catch {}
  return { ...fallback };
}
function saveSort(storageKey, sort) {
  try { localStorage.setItem(storageKey, JSON.stringify(sort)); } catch {}
}
