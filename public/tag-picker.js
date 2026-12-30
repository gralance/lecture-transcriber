// 課程標籤選擇器（新錄音、變更課堂的標籤）：現有標籤排成小膠囊，點一下就選；「＋ 新標籤」輸入後按 Enter 建立並選取。
// public/ 與 web/js/ 各一份，內容必須完全相同（test/shared-copies.test.mjs 會檢查）。
const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** sessions（任意順序）→ 標籤名稱，最近使用（最新一堂課）的在前 */
export function tagsByRecentUse(sessions) {
  const latest = new Map();
  for (const s of sessions) {
    if (!s.course) continue;
    const t = s.createdAt || "";
    if (!latest.has(s.course) || latest.get(s.course) < t) latest.set(s.course, t);
  }
  return [...latest.entries()].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0)).map(([tag]) => tag);
}

/**
 * root: 容器元素；tags: 標籤（已排好序）；selected: 預選的標籤
 * 回傳 { get value() }：目前選取的標籤（"" = 沒選）
 */
export function createTagPicker(root, { tags, selected = "", placeholder = "新標籤名稱", addLabel = "＋ 新標籤" }) {
  let all = [...tags], value = selected && all.includes(selected) ? selected : selected || "";
  if (value && !all.includes(value)) all.unshift(value);

  function render() {
    root.className = "tag-picker";
    root.innerHTML = all.map((t) => `<button type="button" class="chip${t === value ? " on" : ""}" data-tag="${escapeHtml(t)}" aria-pressed="${t === value}">${escapeHtml(t)}</button>`).join("")
      + `<button type="button" class="chip add" data-add>${escapeHtml(addLabel)}</button>`;
  }
  function showNewTagInput() {
    const input = Object.assign(document.createElement("input"), { className: "chip-input", placeholder, enterKeyHint: "done" });
    root.querySelector("[data-add]").replaceWith(input);
    input.focus();
    const commit = () => {
      const t = input.value.trim();
      if (t) { if (!all.includes(t)) all.unshift(t); value = t; }
      render();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); commit(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); render(); }
    });
    input.addEventListener("blur", () => { if (input.isConnected) commit(); });
  }
  root.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-tag]");
    if (chip) { value = chip.dataset.tag; render(); return; }
    if (e.target.closest("[data-add]")) showNewTagInput();
  });
  render();
  return {
    /** 送出時若輸入框還開著，把裡面的字當成新標籤 */
    get value() { const input = root.querySelector(".chip-input"); return input?.value.trim() || value; },
  };
}
