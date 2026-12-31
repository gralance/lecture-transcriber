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

export function initialTags(tags, selected) {
  const all = [...tags];
  const value = selected || "";
  if (value && !all.includes(value)) all.unshift(value);
  return { all, value };
}

export const chipsHtml = (all, value, addLabel) =>
  all
    .map(
      (t) =>
        `<button type="button" class="chip${t === value ? " on" : ""}" data-tag="${escapeHtml(t)}" aria-pressed="${t === value}">${escapeHtml(t)}</button>`,
    )
    .join("") + `<button type="button" class="chip add" data-add>${escapeHtml(addLabel)}</button>`;

export function withNewTag(state, raw) {
  const t = raw.trim();
  if (!t) return state;
  return { all: state.all.includes(t) ? state.all : [t, ...state.all], value: t };
}

function render(P) {
  P.root.className = "tag-picker";
  P.root.innerHTML = chipsHtml(P.state.all, P.state.value, P.addLabel);
}

function onInputKey(P, e, commit) {
  if (e.key !== "Enter" && e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === "Enter") commit();
  else render(P);
}

function showNewTagInput(P) {
  const input = Object.assign(document.createElement("input"), {
    className: "chip-input",
    placeholder: P.placeholder,
    enterKeyHint: "done",
  });
  P.root.querySelector("[data-add]").replaceWith(input);
  input.focus();
  const commit = () => {
    P.state = withNewTag(P.state, input.value);
    render(P);
  };
  input.addEventListener("keydown", (e) => onInputKey(P, e, commit));
  input.addEventListener("blur", () => {
    if (input.isConnected) commit();
  });
}

function onClick(P, e) {
  const chip = e.target.closest("[data-tag]");
  if (chip) {
    P.state = { ...P.state, value: chip.dataset.tag };
    return render(P);
  }
  if (e.target.closest("[data-add]")) showNewTagInput(P);
}

export function createTagPicker(
  root,
  { tags, selected = "", placeholder = "新標籤名稱", addLabel = "＋ 新標籤" },
) {
  const P = { root, placeholder, addLabel, state: initialTags(tags, selected) };
  root.addEventListener("click", (e) => onClick(P, e));
  render(P);
  return {
    get value() {
      const input = root.querySelector(".chip-input");
      return input?.value.trim() || P.state.value;
    },
  };
}
