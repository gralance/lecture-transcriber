import { sortRows, nextSort } from "./table-sort.js";

const LOG = "[vt]";
const escapeAttr = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const cellClass = (c) => `${c.className || ""}${c.align === "end" ? " vt-end" : ""}`;
const DEFAULT_ROW_HEIGHT = 44;

export function createVirtualTable(root, options) {
  const { columns, storageKey, defaultSort, rowAttrs = () => "", emptyHtml = "", overscan = 8 } = options;
  const headerColumns = columns.filter((c) => c.header !== false);
  let sort = loadSort(storageKey, columns, defaultSort);
  let sourceRows = [],
    rows = [];
  let rowHeight = DEFAULT_ROW_HEIGHT,
    activeIndex = -1;
  let renderedRange = "",
    frame = 0;
  const timings = { sortMs: 0, renderMs: 0 };

  root.classList.add("vt");
  root.setAttribute("role", "grid");
  root.tabIndex = 0;
  root.style.setProperty("--vt-cols", headerColumns.map((c) => c.width || "1fr").join(" "));
  root.innerHTML =
    `<div class="vt-head" role="row">${headerColumns.map(headerCellHtml).join("")}</div>` +
    `<div class="vt-body" role="rowgroup"><div class="vt-window"></div></div><div class="vt-empty" hidden></div>`;
  const head = root.querySelector(".vt-head"),
    body = root.querySelector(".vt-body");
  const win = root.querySelector(".vt-window"),
    empty = root.querySelector(".vt-empty");
  updateSortIndicators();

  function headerCellHtml(c) {
    if (c.sortable === false)
      return `<div class="vt-th ${cellClass(c)}" role="columnheader">${c.label || ""}</div>`;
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

  function applySort() {
    const t0 = performance.now();
    const column = columnOf(sort.key);
    rows = column ? sortRows(sourceRows, column, sort.order) : sourceRows.slice();
    timings.sortMs = performance.now() - t0;
    if (rows.length > 2000)
      console.debug(
        `${LOG} 排序 ${sort.key} ${sort.order}：${rows.length} 筆 ${timings.sortMs.toFixed(1)} ms`,
      );
  }
  function setRows(newRows) {
    sourceRows = newRows;
    applySort();
    if (activeIndex >= rows.length) activeIndex = rows.length - 1;
    render(true);
  }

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
    const cells = columns
      .map((c) => {
        const tip = c.tooltip ? ` title="${escapeAttr(c.tooltip(row))}"` : "";
        return `<div class="vt-td ${cellClass(c)}" role="gridcell"${tip}>${c.render(row)}</div>`;
      })
      .join("");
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
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }
  root.addEventListener("scroll", scheduleRender, { passive: true });
  new ResizeObserver(() => {
    measureRowHeight();
    render(true);
  }).observe(root);
  measureRowHeight();

  function scrollToIndex(index) {
    const rowTop = body.offsetTop + index * rowHeight,
      headHeight = head.offsetHeight;
    if (rowTop - headHeight < root.scrollTop) root.scrollTop = rowTop - headHeight;
    else if (rowTop + rowHeight > root.scrollTop + root.clientHeight)
      root.scrollTop = rowTop + rowHeight - root.clientHeight;
  }
  function moveActive(index) {
    if (!rows.length) return;
    activeIndex = Math.max(0, Math.min(rows.length - 1, index));
    scrollToIndex(activeIndex);
    render(true);
  }
  root.addEventListener("keydown", (e) => {
    if (e.target !== root) return;
    const page = Math.max(1, Math.floor(root.clientHeight / rowHeight) - 1);
    const moves = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page };
    if (e.key in moves) moveActive((activeIndex < 0 ? -1 : activeIndex) + moves[e.key]);
    else if (e.key === "Home") moveActive(0);
    else if (e.key === "End") moveActive(rows.length - 1);
    else if (e.key === "Enter" && activeIndex >= 0)
      win.querySelector(`[data-index="${activeIndex}"]`)?.click();
    else return;
    e.preventDefault();
  });

  return { setRows, getSort: () => ({ ...sort }), rowAt: (index) => rows[index], timings };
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
