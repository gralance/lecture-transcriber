import { $, esc, hms, dateStr, STATUS, statusText, getKey, setKey, maskKey, isIOS } from "./common.js";
import { t, applyI18n, getLang, setLang, fmtNum } from "./i18n.js";
applyI18n();
import {
  listSessions,
  putSession,
  updateSession,
  getSession,
  deleteSession,
  searchLines,
  newId,
  persist,
} from "./db.js";
import { checkKey } from "./openai.js";
import { openExport } from "./export-dialog.js";
import { createVirtualTable } from "./virtual-table.js";
import { createTagPicker, tagsByRecentUse } from "./tag-picker.js";

const LOG = "[home]";
const RECORDING_STALE_MS = 120000;
let all = [],
  course = "";
const show = (m) => $(m).classList.add("show");
const hide = (m) => $(m).classList.remove("show");
document
  .querySelectorAll("[data-close]")
  .forEach((b) => (b.onclick = () => b.closest(".mask").classList.remove("show")));
document.querySelectorAll(".mask").forEach(
  (m) =>
    (m.onclick = (e) => {
      if (e.target === m) m.classList.remove("show");
    }),
);

const statusLabel = (s) => statusText(s.status);
const courseChip = (s) =>
  s.course ? `<span class="chip sm">${esc(s.course)}</span>` : '<span class="muted">—</span>';
const table = createVirtualTable($("#table"), {
  storageKey: "sessionSort",
  defaultSort: { key: "createdAt", order: "desc" },
  rowAttrs: (s) => `data-id="${esc(s.id)}"`,
  emptyHtml: () => esc(t($("#q").value.trim() ? "home.noMatch" : "home.emptyW")),
  columns: [
    {
      key: "title",
      label: t("col.name"),
      type: "text",
      width: "minmax(140px, 1fr)",
      className: "name",
      tooltip: (s) => s.title,
      render: (s) => esc(s.title),
    },
    {
      key: "mob",
      header: false,
      className: "mob",
      render: (s) =>
        `${courseChip(s)} ${dateStr(s.createdAt)} · ${hms(s.duration)}${s.status !== "done" ? " · " + esc(statusLabel(s)) : ""}`,
    },
    {
      key: "course",
      label: t("col.course"),
      type: "text",
      width: "minmax(80px, 150px)",
      className: "c-course",
      tooltip: (s) => s.course || "",
      render: courseChip,
    },
    {
      key: "duration",
      label: t("col.duration"),
      type: "number",
      width: "72px",
      align: "end",
      className: "c-dur",
      render: (s) => hms(s.duration),
    },
    {
      key: "createdAt",
      label: t("col.date"),
      type: "number",
      width: "130px",
      align: "end",
      className: "c-date",
      sortValue: (s) => Date.parse(s.createdAt),
      render: (s) => dateStr(s.createdAt),
    },
    {
      key: "status",
      label: t("col.status"),
      type: "text",
      width: "80px",
      className: "c-st",
      sortValue: statusLabel,
      render: (s) => `<span class="tag ${(STATUS[s.status] || [])[1] || ""}">${esc(statusLabel(s))}</span>`,
    },
    {
      key: "actions",
      label: "",
      sortable: false,
      width: "150px",
      align: "end",
      className: "acts",
      render: () =>
        `<button class="ghost" data-act="tag" title="${t("tag.title")}">🏷</button><button class="ghost" data-act="exp" title="${t("btn.export")}">⬇</button><button class="ghost" data-act="ren" title="${t("web.rename")}">✎</button><button class="ghost" data-act="del" title="${t("web.delete")}">🗑</button>`,
    },
  ],
});

async function load() {
  const t0 = performance.now();
  all = await listSessions();
  await markStaleRecordingsInterrupted();
  console.log(`${LOG} 載入 ${all.length} 堂課 ${(performance.now() - t0).toFixed(0)} ms`);
  $("#nAll").textContent = all.length;
  render();
}
async function markStaleRecordingsInterrupted() {
  for (const s of all) {
    if (s.status !== "recording" || Date.now() - new Date(s.updatedAt || s.createdAt) <= RECORDING_STALE_MS)
      continue;
    s.status = "interrupted";
    await updateSession(s.id, (full) => {
      full.status = "interrupted";
    });
  }
}
function renderTagFilter() {
  const counts = {};
  for (const s of all) if (s.course) counts[s.course] = (counts[s.course] || 0) + 1;
  if (course && !counts[course]) course = "";
  const chip = (tag, label, n) =>
    `<button type="button" class="chip${tag === course ? " on" : ""}" data-course="${esc(tag)}">${label} <span class="n">${n}</span></button>`;
  const tags = tagsByRecentUse(all);
  $("#tagFilter").hidden = !tags.length;
  $("#tagFilter").innerHTML =
    chip("", t("home.allChip"), all.length) + tags.map((c) => chip(c, esc(c), counts[c])).join("");
}
function render() {
  renderTagFilter();
  const q = $("#q").value.trim().toLowerCase();
  let rows = course ? all.filter((s) => s.course === course) : all;
  if (q) rows = rows.filter((s) => (s.title + " " + (s.course || "")).toLowerCase().includes(q));
  $("#viewTitle").textContent = course || t("nav.all");
  table.setRows(rows);
}

let searchSeq = 0;
async function searchTranscripts() {
  const q = $("#q").value.trim(),
    my = ++searchSeq;
  if (q.length < 2) {
    $("#hits").hidden = true;
    return;
  }
  const hits = await searchLines(q, 50).catch((e) => {
    console.error(`${LOG} 搜尋失敗`, e);
    return [];
  });
  if (my !== searchSeq) return;
  const ql = q.toLowerCase();
  const mark = (t) => {
    const i = t.toLowerCase().indexOf(ql);
    return i < 0
      ? esc(t)
      : esc(t.slice(0, i)) +
          "<mark>" +
          esc(t.slice(i, i + q.length)) +
          "</mark>" +
          esc(t.slice(i + q.length));
  };
  $("#hits").hidden = !hits.length;
  $("#hits").innerHTML = hits.length
    ? `<h3>${t("web.hits", { n: fmtNum(hits.length) + (hits.length >= 50 ? "+" : "") })}</h3>` +
      hits
        .map(({ session: s, line: l }) => {
          const t = (l.en || "") + " " + (l.zh || "");
          return `<div class="hit" data-href="session.html?id=${esc(s.id)}&i=${+l.i}&t=${+l.start}"><div>${mark(t.length > 220 ? t.slice(0, 220) + "…" : t)}</div><div class="sub">${esc(s.title)} · ${hms(l.start)}</div></div>`;
        })
        .join("")
    : "";
}
let filterTimer = 0,
  searchTimer = 0;
$("#q").oninput = () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(render, 120);
  clearTimeout(searchTimer);
  searchTimer = setTimeout(searchTranscripts, 300);
};
$("#tagFilter").onclick = (e) => {
  const c = e.target.closest("[data-course]");
  if (c) {
    course = c.dataset.course;
    render();
  }
};
$("#hits").onclick = (e) => {
  const h = e.target.closest(".hit");
  if (h) location.href = h.dataset.href;
};

$("#table").addEventListener("click", async (e) => {
  const row = e.target.closest(".vt-row[data-id]");
  if (!row) return;
  const id = row.dataset.id,
    act = e.target.closest("[data-act]")?.dataset.act;
  const s = all.find((x) => x.id === id);
  if (!s) return;
  if (act === "del") {
    if (confirm(t("web.confirmDelete", { title: s.title }))) {
      await deleteSession(id);
      load();
    }
    return;
  }
  if (act === "ren") {
    const name = prompt(t("session.newName"), s.title)?.trim();
    if (name && name !== s.title) {
      await updateSession(id, (full) => {
        full.title = name;
      });
      load();
    }
    return;
  }
  if (act === "tag") return openTagDialog(s);
  if (act === "exp") {
    openExport(await getSession(id));
    return;
  }
  location.href = (s.status === "recording" ? "live.html?id=" : "session.html?id=") + id;
});

let tagDialog = null;
function openTagDialog(s) {
  $("#tagTitle").textContent = s.title;
  tagDialog = {
    id: s.id,
    picker: createTagPicker($("#tagPick"), {
      tags: tagsByRecentUse(all),
      selected: s.course || "",
      placeholder: t("tag.newPh"),
      addLabel: t("tag.add"),
    }),
  };
  show("#mTag");
}
async function saveTag(tag) {
  await updateSession(tagDialog.id, (full) => {
    full.course = tag;
  });
  hide("#mTag");
  load();
}
$("#fTag").onsubmit = (e) => {
  e.preventDefault();
  saveTag(tagDialog.picker.value);
};
$("#bNoTag").onclick = () => saveTag("");

let newCoursePicker = null;
$("#btnRec").onclick = async () => {
  if (!getKey()) {
    show("#mSet");
    $("#setMsg").textContent = t("web.setKeyFirst");
    return;
  }
  const f = $("#fNew");
  newCoursePicker = createTagPicker($("#newCourse"), {
    tags: tagsByRecentUse(all),
    selected: localStorage.lastCourse ?? tagsByRecentUse(all)[0] ?? "",
    placeholder: t("tag.newPh"),
    addLabel: t("tag.add"),
  });
  const d = new Date();
  f.ttl.value = t("new.defaultTitle", { date: `${d.getMonth() + 1}/${d.getDate()}` });
  if (!isIOS() && navigator.mediaDevices?.enumerateDevices) {
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(
      (x) =>
        x.kind === "audioinput" && x.deviceId && x.deviceId !== "default" && x.deviceId !== "communications",
    );
    const sel = f.mic,
      saved = localStorage.micId || "";
    sel.innerHTML =
      `<option value="">${t("mic.systemDefault")}</option>` +
      devs
        .map(
          (x, k) =>
            `<option value="${esc(x.deviceId)}">${esc(x.label || t("mic.numbered", { n: k + 1 }))}</option>`,
        )
        .join("");
    sel.value = devs.some((x) => x.deviceId === saved) ? saved : "";
    $("#micField").hidden = false;
  }
  show("#mNew");
  if (!isIOS()) f.ttl.select();
};
$("#fNew").onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!$("#micField").hidden) localStorage.micId = f.mic.value;
  localStorage.lastCourse = newCoursePicker.value;
  const s = {
    id: newId(),
    title: f.ttl.value.trim() || t("new.untitled"),
    course: newCoursePicker.value,
    createdAt: new Date().toISOString(),
    status: "recording",
    duration: 0,
    lines: [],
    audioParts: [],
  };
  await putSession(s);
  persist();
  location.href = "live.html?id=" + s.id;
};

$("#btnSet").onclick = () => {
  $("#keyMask").textContent = maskKey(getKey());
  $("#setMsg").textContent = "";
  $("#fSet").key.value = "";
  $("#fSet").liveZh.checked = localStorage.liveZh !== "0";
  $("#fSet").noise.checked = localStorage.noiseSuppression === "1";
  $("#fSet").lang.value = localStorage.lang === "auto" ? "auto" : "en";
  $("#fSet").uiLang.value = getLang();
  show("#mSet");
};
$("#fSet").onsubmit = (e) => {
  e.preventDefault();
  const k = e.target.key.value.trim();
  if (k) setKey(k);
  localStorage.liveZh = e.target.liveZh.checked ? "1" : "0";
  localStorage.noiseSuppression = e.target.noise.checked ? "1" : "0";
  localStorage.lang = e.target.lang.value;
  if (e.target.uiLang.value !== getLang()) {
    if (k) e.target.key.value = "";
    setLang(e.target.uiLang.value);
    return location.reload();
  }
  e.target.key.value = "";
  $("#keyMask").textContent = maskKey(getKey());
  $("#setMsg").textContent = t("web.saved");
  $("#noKey").hidden = !!getKey();
};
$("#bTest").onclick = async () => {
  const k = $("#fSet").key.value.trim() || getKey();
  if (!k) return ($("#setMsg").textContent = t("web.noKeyToTest"));
  $("#setMsg").textContent = t("web.testing");
  try {
    await checkKey(k);
    $("#setMsg").textContent = "✓ " + t("web.keyOk");
  } catch (e) {
    $("#setMsg").textContent =
      "⚠ " + (e.status === 401 ? t("web.keyInvalid") : e.status === 404 ? t("web.keyNoModel") : e.message);
  }
};
$("#bForget").onclick = () => {
  if (confirm(t("web.confirmForget"))) {
    setKey("");
    $("#keyMask").textContent = maskKey("");
    $("#noKey").hidden = false;
  }
};

$("#noKey").hidden = !!getKey();
$("#noHttps").hidden = window.isSecureContext;
load();
