import { $, esc, api, hms, dateStr, STATUS, statusText, findBuiltinMic, syncUiLang } from "/common.js";
import { t, applyI18n, getLang, setLang, serverMsg, fmtNum } from "/i18n.js";
applyI18n();
import { openExport } from "/export-dialog.js";
import { createVirtualTable } from "/virtual-table.js";
import { createTagPicker, tagsByRecentUse } from "/tag-picker.js";
let sessions = [],
  trash = [],
  view = "home",
  course = "";
const HOME_RECENT_COUNT = 8;

function statusLabel(s) {
  let label = statusText(s.status);
  if (s.status === "refining" && s.refine) label += ` ${s.refine.pct}%`;
  return label;
}
function actionButtons(s) {
  return view === "trash"
    ? `<button class="ghost" data-restore="${esc(s.id)}">${t("home.restore")}</button><button class="ghost" data-del="${esc(s.id)}">${t("home.deleteForever")}</button>`
    : `<button class="ghost" data-retag="${esc(s.id)}" title="${t("tag.title")}">🏷</button><button class="ghost" data-exp="${esc(s.id)}" title="${t("exp.title")}">⬇ ${t("btn.export")}</button><button class="ghost" data-del="${esc(s.id)}" title="${t("home.toTrash")}">🗑</button>`;
}
const table = createVirtualTable($("#table"), {
  storageKey: "sessionSort",
  defaultSort: { key: "createdAt", order: "desc" },
  rowAttrs: (s) => `data-id="${esc(s.id)}" data-st="${esc(s.status)}"`,
  columns: [
    {
      key: "title",
      label: t("col.name"),
      type: "text",
      width: "minmax(160px, 1fr)",
      className: "name",
      tooltip: (s) => s.title,
      render: (s) => esc(s.title),
    },
    {
      key: "course",
      label: t("col.course"),
      type: "text",
      width: "minmax(90px, 160px)",
      className: "c-course",
      tooltip: (s) => s.course,
      render: (s) => `<span class="chip sm">${esc(s.course)}</span>`,
    },
    {
      key: "duration",
      label: t("col.duration"),
      type: "number",
      width: "80px",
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
      width: "100px",
      className: "c-st",
      sortValue: statusLabel,
      render: (s) => `<span class="tag ${(STATUS[s.status] || [])[1] || ""}">${esc(statusLabel(s))}</span>`,
    },
    {
      key: "actions",
      label: "",
      sortable: false,
      width: "170px",
      align: "end",
      className: "rowact",
      render: actionButtons,
    },
  ],
});

async function load() {
  sessions = await api("/api/sessions");
  if (view === "trash") trash = await api("/api/trash");
  render();
}
function courses() {
  const m = {};
  for (const s of sessions) m[s.course] = (m[s.course] || 0) + 1;
  return m;
}

function visibleSessions(q) {
  let list = view === "trash" ? trash : sessions;
  if (course && view !== "trash") list = list.filter((s) => s.course === course);
  if (q) list = list.filter((s) => (s.title + " " + s.course).toLowerCase().includes(q));
  if (view === "home" && !q && !course) list = list.slice(0, HOME_RECENT_COUNT);
  return list;
}
function renderTagFilter(counts) {
  const chip = (tag, label, n) =>
    `<button type="button" class="chip${tag === course ? " on" : ""}" data-course="${esc(tag)}">${label}${n ? ` <span class="n">${n}</span>` : ""}</button>`;
  $("#tagFilter").hidden = view === "trash";
  $("#tagFilter").innerHTML =
    chip("", t("home.allChip"), sessions.length) +
    tagsByRecentUse(sessions)
      .map((c) => chip(c, esc(c), counts[c]))
      .join("");
}
function render() {
  const counts = courses();
  if (course && !counts[course]) course = "";
  $("#nAll").textContent = sessions.length || "";
  document.querySelectorAll(".nav").forEach((n) => n.classList.toggle("on", n.dataset.view === view));
  renderTagFilter(counts);
  const q = $("#q").value.trim().toLowerCase();
  const list = visibleSessions(q);
  $("#viewTitle").textContent =
    t(view === "home" ? "nav.home" : view === "all" ? "nav.all" : "nav.trash") +
    (course && view !== "trash" ? ` · ${course}` : "");
  table.setRows(list);
  $("#empty").hidden = list.length > 0 || !!q;
  clearTimeout(render.t);
  if (sessions.some((s) => s.status === "queued" || s.status === "refining"))
    render.t = setTimeout(load, 3000);
}

let qSeq = 0;
async function searchText() {
  const q = $("#q").value.trim(),
    my = ++qSeq;
  if (q.length < 2 || view === "trash") {
    $("#hits").hidden = true;
    return;
  }
  const hits = await api("/api/search?q=" + encodeURIComponent(q)).catch(() => []);
  if (my !== qSeq) return;
  const snip = (t) => esc(t).replace(/«/g, "<mark>").replace(/»/g, "</mark>");
  $("#hits").hidden = false;
  $("#hits").innerHTML =
    `<h3>${t(hits.length >= 100 ? "home.hitsMore" : "home.hits", { n: fmtNum(hits.length) })}</h3>` +
    (hits.length
      ? hits
          .slice(0, 50)
          .map(
            (h) =>
              `<div class="hit" data-href="/session.html?id=${encodeURIComponent(h.id)}&t=${+h.start}&i=${+h.i}"><div>${snip(h.snippet)}</div><div class="sub">${esc(h.course)} · ${esc(h.title)} · ${hms(h.start)}</div></div>`,
          )
          .join("")
      : `<div class="sub" style="color:var(--sub)">${t("home.noHits")}</div>`);
}

document.addEventListener("click", async (e) => {
  const nav = e.target.closest("[data-view]");
  const chip = e.target.closest("[data-course]");
  if (chip) {
    course = chip.dataset.course;
    return render();
  }
  const tagBtn = e.target.closest("[data-retag]");
  if (tagBtn) {
    e.stopPropagation();
    return openTagDialog(tagBtn.dataset.retag);
  }
  if (nav) {
    view = nav.dataset.view;
    if (view === "trash") trash = await api("/api/trash");
    return render();
  }
  const del = e.target.closest("[data-del]");
  if (del) {
    e.stopPropagation();
    if (view === "trash" && !confirm(t("home.confirmDeleteForever"))) return;
    await api(`/api/sessions/${del.dataset.del}`, { method: "DELETE" });
    return load();
  }
  const ex = e.target.closest("[data-exp]");
  if (ex) {
    e.stopPropagation();
    return openExport(ex.dataset.exp);
  }
  const rs = e.target.closest("[data-restore]");
  if (rs) {
    e.stopPropagation();
    await api(`/api/sessions/${rs.dataset.restore}/restore`, { method: "POST" });
    return load();
  }
  const hit = e.target.closest("[data-href]");
  if (hit) return (location.href = hit.dataset.href);
  const tr = e.target.closest(".vt-row[data-id]");
  if (tr && view !== "trash")
    location.href = (tr.dataset.st === "recording" ? "/live.html?id=" : "/session.html?id=") + tr.dataset.id;
});
$("#q").addEventListener("input", () => {
  clearTimeout(render.filterTimer);
  render.filterTimer = setTimeout(render, 120);
  clearTimeout(searchText.t);
  searchText.t = setTimeout(searchText, 250);
});

let tagDialog = null;
function openTagDialog(id) {
  const s = sessions.find((x) => x.id === id);
  if (!s) return;
  $("#tagTitle").textContent = s.title;
  $("#tagHint").textContent = "";
  tagDialog = {
    id,
    picker: createTagPicker($("#tagPick"), {
      tags: tagsByRecentUse(sessions),
      selected: s.course,
      placeholder: t("tag.newPh"),
      addLabel: t("tag.add"),
    }),
  };
  $("#tagMask").classList.add("show");
}
$("#tagCancel").onclick = () => $("#tagMask").classList.remove("show");
$("#tagForm").onsubmit = async (e) => {
  e.preventDefault();
  const tag = tagDialog.picker.value;
  if (!tag) return ($("#tagHint").textContent = t("tag.pickOne"));
  try {
    await api(`/api/sessions/${tagDialog.id}`, { method: "PATCH", body: { course: tag } });
    $("#tagMask").classList.remove("show");
    load();
  } catch (err) {
    $("#tagHint").textContent = "⚠ " + serverMsg(err.message);
  }
};

let newCoursePicker = null;
$("#btnRec").onclick = async () => {
  $("#mask").classList.add("show");
  newCoursePicker = createTagPicker($("#fCourse"), {
    tags: tagsByRecentUse(sessions),
    selected: localStorage.lastCourse || tagsByRecentUse(sessions)[0] || "",
    placeholder: t("tag.newPh"),
    addLabel: t("tag.add"),
  });
  $("#fTitle").value = "";
  $("#fZh").checked = localStorage.showZh !== "0";
  setTimeout(() => $("#fTitle").focus(), 50);
  try {
    const m = await findBuiltinMic();
    $("#fMic").textContent = m ? t("new.micLabel", { label: m.label }) : "⚠ " + t("mic.noBuiltinShort");
  } catch {
    $("#fHint").textContent = "⚠ " + t("new.noMicPerm");
  }
};
$("#fCancel").onclick = () => $("#mask").classList.remove("show");
$("#form").onsubmit = async (e) => {
  e.preventDefault();
  $("#fGo").disabled = true;
  const course = newCoursePicker.value || "未分類",
    title = $("#fTitle").value.trim(),
    zh = $("#fZh").checked;
  localStorage.lastCourse = course;
  localStorage.showZh = zh ? "1" : "0";
  const s = await api("/api/sessions", { method: "POST", body: { course, title } });
  location.href = `/live.html?id=${s.id}&autostart=1`;
};

async function engine() {
  try {
    const st = await api("/api/status");
    $("#engine").classList.toggle("ok", st.whisperReady);
    $("#engine span").textContent =
      t(st.whisperReady ? "engine.ready" : "engine.loading") +
      (st.translate?.hasKey ? "" : " · " + t("engine.noKey"));
    if (!st.whisperReady) setTimeout(engine, 1500);
  } catch {
    $("#engine span").textContent = t("engine.offline");
    setTimeout(engine, 3000);
  }
}
let cfg = null;
const CLOUD_MODELS = {
  openai: [["gpt-6-luna", "GPT-6 Luna", "set.defaultCheap"]],
  claude: [
    ["claude-haiku-5-5", "Claude Haiku 5.5", "set.defaultTag"],
    ["claude-sonnet-5-6", "Claude Sonnet 5.6"],
  ],
};
function modelOptions(provider) {
  if (provider === "local")
    return (cfg.localModels || []).map((m) => [
      m.file,
      m.label + (m.available === false ? t("set.notDownloaded") : ""),
      m.available === false,
    ]);
  const current = provider === "claude" ? cfg.claudeModel : cfg.openaiModel;
  const list = CLOUD_MODELS[provider].map(([v, label, tag]) => [v, label + (tag ? t(tag) : ""), false]);
  if (current && !list.some(([v]) => v === current))
    list.unshift([current, current + t("set.custom"), false]);
  return list;
}
function fillModelSelect(provider) {
  const selected =
    provider === "claude" ? cfg.claudeModel : provider === "local" ? cfg.localModel : cfg.openaiModel;
  $("#sModel").innerHTML = modelOptions(provider)
    .map(
      ([v, label, disabled]) =>
        `<option value="${esc(v)}"${disabled ? " disabled" : ""}${v === selected ? " selected" : ""}>${esc(label)}</option>`,
    )
    .join("");
}
$("#btnSet").onclick = async () => {
  cfg = await api("/api/config");
  $("#sProv").value = cfg.provider;
  fillModelSelect(cfg.provider);
  showProviderFields(cfg.provider);
  $("#sCuUrl").value = cfg.customBaseUrl || "";
  $("#sCuModel").value = cfg.customModel || "";
  $("#sCuKey").value = "";
  $("#sCuMsg").textContent = "";
  $("#sCuState").textContent = cfg.hasCustomKey ? `（…${cfg.customKeyTail}）` : t("set.keyUnset");
  $("#sOaKey").value = "";
  $("#sAnKey").value = "";
  $("#sAuto").checked = cfg.autoRefine;
  $("#sLiveZh").checked = cfg.liveZh !== false;
  $("#sNoise").checked = !!cfg.noiseSuppression;
  $("#sLang").value = cfg.language === "auto" ? "auto" : "en";
  $("#sOaState").textContent =
    cfg.openaiKeySource === "env" ? t("set.keyFromEnv") : t(cfg.hasOpenaiKey ? "set.keySet" : "set.keyUnset");
  $("#sImportMsg").textContent = "";
  $("#sAnState").textContent = t(cfg.hasAnthropicKey ? "set.keySet" : "set.keyUnset");
  $("#sUiLang").value = getLang();
  $("#setMask").classList.add("show");
};
function showProviderFields(p) {
  $("#sCustom").hidden = p !== "custom";
  $("#sModelField").hidden = p === "custom";
  if (p !== "custom") fillModelSelect(p);
}
$("#sProv").onchange = () => showProviderFields($("#sProv").value);
$("#sCuTest").onclick = async () => {
  $("#sCuMsg").textContent = t("web.testing");
  const r = await api("/api/config/test-custom", {
    method: "POST",
    body: { baseUrl: $("#sCuUrl").value, key: $("#sCuKey").value },
  }).catch((e) => ({ ok: false, error: e.message }));
  $("#sCuMsg").textContent = r.ok
    ? t("set.testOk", { n: r.models.length }) +
      (r.models.length ? "：" + r.models.slice(0, 8).join(", ") : "")
    : t("set.testFail") + r.error;
};
$("#sImportKey").onclick = async () => {
  const r = await api("/api/config/import-ext-key", { method: "POST", body: {} }).catch((e) => ({
    ok: false,
    error: e.message,
  }));
  $("#sImportMsg").textContent = r.ok ? t("set.importOk", { tail: r.tail }) : t("set.importNone");
  if (r.ok) {
    cfg = r.config;
    $("#sOaState").textContent = t("set.keySet");
  }
};
$("#sCancel").onclick = () => $("#setMask").classList.remove("show");
$("#setForm").onsubmit = async (e) => {
  e.preventDefault();
  const p = $("#sProv").value;
  const modelField =
    p === "custom"
      ? {}
      : {
          [p === "claude" ? "claudeModel" : p === "local" ? "localModel" : "openaiModel"]: $("#sModel").value,
        };
  await api("/api/config", {
    method: "POST",
    body: {
      provider: p,
      ...modelField,
      customBaseUrl: $("#sCuUrl").value,
      customModel: $("#sCuModel").value,
      customKey: $("#sCuKey").value,
      openaiKey: $("#sOaKey").value,
      anthropicKey: $("#sAnKey").value,
      autoRefine: $("#sAuto").checked,
      liveZh: $("#sLiveZh").checked,
      noiseSuppression: $("#sNoise").checked,
      language: $("#sLang").value,
      uiLang: $("#sUiLang").value,
    },
  });
  $("#setMask").classList.remove("show");
  if ($("#sUiLang").value !== getLang()) {
    setLang($("#sUiLang").value);
    return location.reload();
  }
  engine();
};

syncUiLang();
engine();
load();
