const escapeHtml = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

export function tagsByRecentUse(sessions) {
  const latest = new Map();
  for (const s of sessions) {
    if (!s.course) continue;
    const t = s.createdAt || "";
    if (!latest.has(s.course) || latest.get(s.course) < t) latest.set(s.course, t);
  }
  return [...latest.entries()].sort((a, b) => (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0)).map(([tag]) => tag);
}

export function createTagPicker(
  root,
  { tags, selected = "", placeholder = "新標籤名稱", addLabel = "＋ 新標籤" },
) {
  let all = [...tags],
    value = selected && all.includes(selected) ? selected : selected || "";
  if (value && !all.includes(value)) all.unshift(value);

  function render() {
    root.className = "tag-picker";
    root.innerHTML =
      all
        .map(
          (t) =>
            `<button type="button" class="chip${t === value ? " on" : ""}" data-tag="${escapeHtml(t)}" aria-pressed="${t === value}">${escapeHtml(t)}</button>`,
        )
        .join("") + `<button type="button" class="chip add" data-add>${escapeHtml(addLabel)}</button>`;
  }
  function showNewTagInput() {
    const input = Object.assign(document.createElement("input"), {
      className: "chip-input",
      placeholder,
      enterKeyHint: "done",
    });
    root.querySelector("[data-add]").replaceWith(input);
    input.focus();
    const commit = () => {
      const t = input.value.trim();
      if (t) {
        if (!all.includes(t)) all.unshift(t);
        value = t;
      }
      render();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        commit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        render();
      }
    });
    input.addEventListener("blur", () => {
      if (input.isConnected) commit();
    });
  }
  root.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-tag]");
    if (chip) {
      value = chip.dataset.tag;
      render();
      return;
    }
    if (e.target.closest("[data-add]")) showNewTagInput();
  });
  render();
  return {
    get value() {
      const input = root.querySelector(".chip-input");
      return input?.value.trim() || value;
    },
  };
}
