import { $, esc, api, hms, dateStr, md, syncUiLang } from "/common.js";
import { t, applyI18n, serverMsg } from "/i18n.js";
applyI18n();
syncUiLang();
import { openExport } from "/export-dialog.js";
const qs = new URLSearchParams(location.search),
  id = qs.get("id");
let S,
  showZh = localStorage.showZh !== "0",
  fs = +localStorage.fs || 17,
  onlyStars = false,
  cur = -1;

function render() {
  const ls = onlyStars ? S.lines.filter((l) => l.star) : S.lines;
  $("#list").innerHTML = ls.length
    ? ls
        .map(
          (l) => `<div class="ln${l.star ? " star" : ""}" data-i="${+l.i}" data-s="${+l.start}">
    <div class="t">${hms(l.start)}</div><div class="c"><div class="en">${esc(l.en)}</div>${l.lang === "zh" ? "" : `<div class="zh">${esc(l.zh)}</div>`}</div>
    <button class="ghost sbtn" title="${t("session.starToggle")}">⭐</button></div>`,
        )
        .join("")
    : `<div class="empty">${t(onlyStars ? "session.noStars" : "session.noLines")}</div>`;
  cur = -1;
}
function applyView() {
  $("#tx").style.setProperty("--fs", fs + "px");
  $("#tx").classList.toggle("hide-zh", !showZh);
  $("#bZh").textContent = t(showZh ? "view.zhOn" : "view.zhOff");
  $("#bStars").classList.toggle("primary", onlyStars);
}
$("#bSmall").onclick = () => {
  fs = Math.max(13, fs - 1);
  localStorage.fs = fs;
  applyView();
};
$("#bBig").onclick = () => {
  fs = Math.min(30, fs + 2);
  localStorage.fs = fs;
  applyView();
};
$("#bZh").onclick = () => {
  showZh = !showZh;
  localStorage.showZh = showZh ? "1" : "0";
  applyView();
};
$("#bStars").onclick = () => {
  onlyStars = !onlyStars;
  applyView();
  render();
};
$("#bCopy").onclick = async () => {
  await navigator.clipboard.writeText(S.dir);
  $("#status").textContent = t("session.copied", { dir: S.dir });
};

$("#list").addEventListener("click", async (e) => {
  const ln = e.target.closest(".ln");
  if (!ln) return;
  if (e.target.closest(".sbtn")) {
    const l = S.lines[+ln.dataset.i];
    l.star = !l.star;
    ln.classList.toggle("star", l.star);
    await api(`/api/sessions/${id}`, { method: "PATCH", body: { lines: S.lines } }).catch((e) => {
      l.star = !l.star;
      ln.classList.toggle("star", l.star);
      alert(serverMsg(e.message));
    });
    return;
  }
  if (!S.hasAudio) return;
  $("#audio").currentTime = +ln.dataset.s;
  $("#audio").play();
});
$("#audio").addEventListener("timeupdate", () => {
  const t = $("#audio").currentTime;
  let k = -1;
  for (const l of S.lines) {
    if (l.start <= t + 0.05) k = l.i;
    else break;
  }
  if (k === cur) return;
  document.querySelector(".ln.cur")?.classList.remove("cur");
  const el = document.querySelector(`.ln[data-i="${k}"]`);
  if (el) {
    el.classList.add("cur");
    if (!$("#audio").paused) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  cur = k;
});
$("#rate").onchange = () => ($("#audio").playbackRate = +$("#rate").value);
document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
  if (e.code === "Space") {
    e.preventDefault();
    const a = $("#audio");
    a.paused ? a.play() : a.pause();
  }
});
$("#title").onclick = async () => {
  const name = prompt(t("session.newName"), S.title);
  if (!name || name === S.title) return;
  await api(`/api/sessions/${id}`, { method: "PATCH", body: { title: name } });
  S.title = name;
  $("#title").textContent = name;
  document.title = name + " · " + t("app.name");
};

$("#bExp").onclick = () => openExport(id);

const busy = () => S.status === "queued" || S.status === "refining";
$("#bRefine").onclick = async () => {
  if (!confirm(t("session.refineConfirm"))) return;
  try {
    await api(`/api/sessions/${id}/refine`, { method: "POST" });
  } catch (e) {
    return alert(serverMsg(e.message));
  }
  S.status = "queued";
  showRefine();
  poll();
};
function showRefine() {
  $("#bRefine").disabled = busy() || !S.hasAudio;
  $("#status").textContent =
    S.status === "queued"
      ? "⏳ " + t("session.queued")
      : S.status === "refining"
        ? "✨ " + t("session.refining", { pct: S.refine?.pct ?? 0 })
        : S.refineError
          ? "⚠ " + t("session.refineFailed") + S.refineError.slice(0, 80)
          : S.refined
            ? "✓ " + t("session.refined")
            : "";
}
async function poll() {
  clearTimeout(poll.t);
  const st = await api(`/api/sessions/${id}`).catch(() => null);
  if (!st) return (poll.t = setTimeout(poll, 3000));
  const was = busy();
  Object.assign(S, {
    status: st.status,
    refine: st.refine,
    refineError: st.refineError,
    refined: st.refined,
  });
  if (busy()) {
    showRefine();
    poll.t = setTimeout(poll, 2000);
    return;
  }
  if (was) {
    S.lines = st.lines;
    render();
  }
  showRefine();
  translatePending();
}

let zhTimer = null;
async function translatePending() {
  if (busy() || zhTimer) return;
  if (!S.lines.some((l) => l.en && (l.needsTranslate || !l.zh))) return;
  const r = await api(`/api/sessions/${id}/translate`, { method: "POST" }).catch((e) => ({
    error: e.message,
  }));
  if (r.error) {
    $("#status").textContent = "⚠ " + t("session.translateReqFailed") + serverMsg(r.error);
    return;
  }
  if (!r.hasKey) {
    $("#status").textContent = t("session.noKey");
    return;
  }
  const tick = async () => {
    const st = await api(`/api/sessions/${id}`).catch(() => null);
    if (st && !busy()) {
      for (const nl of st.lines) {
        const l = S.lines[nl.i];
        if (l && l.en === nl.en && nl.zh && l.zh !== nl.zh) {
          l.zh = nl.zh;
          delete l.needsTranslate;
          const el = document.querySelector(`.ln[data-i="${l.i}"] .zh`);
          if (el) el.textContent = l.zh;
        }
      }
      const left = S.lines.filter((l) => l.en && !l.zh).length;
      if (!st.zhPending || !left) {
        zhTimer = null;
        showRefine();
        return;
      }
      $("#status").textContent = t("session.translatingLeft", { n: left });
    }
    zhTimer = setTimeout(tick, 1000);
  };
  zhTimer = setTimeout(tick, 500);
}

(async () => {
  applyView();
  try {
    S = await api(`/api/sessions/${id}`);
  } catch {
    $("#list").innerHTML = `<div class="empty">${t("session.notFound")}</div>`;
    return;
  }
  if (S.status === "recording") return (location.href = "/live.html?id=" + id);
  document.title = S.title + " · " + t("app.name");
  $("#title").textContent = S.title;
  $("#meta").innerHTML =
    `<span class="chip sm">${esc(S.course)}</span> ${dateStr(S.createdAt)} · ${hms(S.duration)}`;
  render();
  if (S.hasAudio) $("#audio").src = `/api/sessions/${id}/audio`;
  else $("#player").innerHTML = `<span class="status">${t("session.noAudio")}</span>`;
  showRefine();
  if (busy()) poll();
  else translatePending();
  if (qs.has("i") || qs.has("t")) {
    const t = +qs.get("t") || 0;
    const l =
      (qs.has("i") && S.lines.find((x) => x.i === +qs.get("i") && Math.abs(x.start - t) < 1)) ||
      S.lines.reduce((a, x) => (x.start <= t + 0.05 ? x : a), S.lines[0]);
    const el = l && document.querySelector(`.ln[data-i="${l.i}"]`);
    if (el) {
      el.classList.add("hl");
      el.scrollIntoView({ block: "center" });
      setTimeout(() => el.classList.remove("hl"), 6000);
    }
    if (S.hasAudio) $("#audio").currentTime = l ? l.start : t;
  }
  $("#notes").innerHTML = S.notes
    ? md(S.notes)
    : `<p style="color:var(--sub)">${t("notes.none")}</p><p>${t("notes.runInTerminal")}</p><p><code>cd ~/Lectures &amp;&amp; claude</code></p><p>${t("notes.thenHtml")}</p><p style="color:var(--muted);font-size:12px">${esc(t("notes.folder", { dir: S.dir }))}</p>`;
})();
