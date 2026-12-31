import { $, esc, hms, dateStr } from "./common.js";
import { t, applyI18n } from "./i18n.js";
applyI18n();
import { getSession, putSession, deleteSession, getPartBlob } from "./db.js";
import { openExport } from "./export-dialog.js";
import { TranslateQueue } from "./translate-queue.js";
const qs = new URLSearchParams(location.search),
  id = qs.get("id");
let S,
  showZh = localStorage.showZh !== "0",
  fs = +localStorage.fs || 18,
  onlyStars = false,
  cur = -1;
const audio = $("#audio");
const status = (t, w) => {
  $("#status").textContent = t || "";
  $("#status").classList.toggle("warn", !!w);
};

function render() {
  const ls = onlyStars ? S.lines.filter((l) => l.star) : S.lines;
  $("#list").innerHTML = ls.length
    ? ls
        .map(
          (l) => `<div class="ln${l.star ? " star" : ""}" data-i="${+l.i}">
    <div class="t">${hms(l.start)}</div><div class="c"><div class="en">${esc(l.en)}</div>${l.lang === "zh" ? "" : `<div class="zh">${esc(l.zh)}</div>`}</div>
    <button class="ghost sbtn" title="${t("session.starToggle")}">⭐</button></div>`,
        )
        .join("")
    : `<div class="empty">${t(onlyStars ? "session.noStars" : "session.noLines")}</div>`;
  cur = -1;
  fillBtn();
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
  fs = Math.min(32, fs + 2);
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
$("#bExp").onclick = () => openExport(S);
$("#bDel").onclick = async () => {
  if (confirm(t("web.confirmDelete", { title: S.title }))) {
    await deleteSession(id);
    location.href = "index.html";
  }
};
$("#title").onclick = async () => {
  const name = prompt(t("session.newName"), S.title);
  if (!name || name.trim() === S.title) return;
  S.title = name.trim();
  await putSession(S);
  $("#title").textContent = S.title;
  document.title = S.title + " · " + t("app.name");
};

let partIdx = -1,
  urls = [];
const parts = () => S.audioParts || [];
const partAt = (t) => {
  let k = 0;
  parts().forEach((p, j) => {
    if (p.offset <= t + 0.01) k = j;
  });
  return k;
};
async function loadPart(k) {
  if (k === partIdx) return true;
  if (!urls[k]) {
    const b = await getPartBlob(id, k, parts()[k].mime);
    if (!b) return false;
    urls[k] = URL.createObjectURL(b);
  }
  partIdx = k;
  audio.src = urls[k];
  await new Promise((r) => {
    audio.addEventListener("loadedmetadata", r, { once: true });
    audio.addEventListener("error", r, { once: true });
    audio.load();
  });
  audio.playbackRate = +$("#rate").value;
  $("#partInfo").textContent = parts().length > 1 ? t("web.part", { k: k + 1, n: parts().length }) : "";
  return true;
}
const timeline = () => (parts()[partIdx]?.offset || 0) + audio.currentTime;
async function seek(sec, play = true) {
  if (!parts().length) return;
  const k = partAt(sec);
  if (!(await loadPart(k))) return status(t("web.partMissing"), true);
  audio.currentTime = Math.max(0, sec - parts()[k].offset);
  if (play) audio.play().catch(() => {});
}
audio.addEventListener("ended", async () => {
  if (partIdx + 1 < parts().length) {
    await loadPart(partIdx + 1);
    audio.play().catch(() => {});
  }
});
audio.addEventListener("timeupdate", () => {
  const t = timeline();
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
    if (!audio.paused) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  cur = k;
});
$("#rate").onchange = () => (audio.playbackRate = +$("#rate").value);
$("#list").addEventListener("click", async (e) => {
  const ln = e.target.closest(".ln");
  if (!ln) return;
  const l = S.lines[+ln.dataset.i];
  if (e.target.closest(".sbtn")) {
    l.star = !l.star;
    ln.classList.toggle("star", l.star);
    await putSession(S);
    return;
  }
  seek(l.start);
});
document.addEventListener("keydown", (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.code === "Space") {
    e.preventDefault();
    audio.paused ? audio.play() : audio.pause();
  }
});

const missing = () => S.lines.filter((l) => l.en && !l.zh);
function fillBtn() {
  const n = missing().length;
  $("#bFill").hidden = !n;
  $("#bFill").textContent = t("web.fillN", { n });
}
$("#bFill").onclick = async () => {
  $("#bFill").disabled = true;
  const tq = new TranslateQueue({
    onDone: (l, zh) => {
      l.zh = zh;
      const el = document.querySelector(`.ln[data-i="${+l.i}"] .zh`);
      if (el) el.textContent = zh;
      putSession(S);
      status(t("session.translatingLeft", { n: missing().length }));
    },
    onError: (e, fatal) => status("⚠ " + (fatal ? t("web.keyInvalidOrUnset") : e.message), true),
  });
  for (const l of missing()) tq.add(l, S.lines[l.i - 1]?.en || "");
  await tq.idle(10 * 60 * 1000);
  $("#bFill").disabled = false;
  fillBtn();
  if (!missing().length) status("✓ " + t("web.translateDone"));
};

(async () => {
  applyView();
  S = await getSession(id);
  if (!S) {
    $("#list").innerHTML = `<div class="empty">${t("session.notFound")}</div>`;
    $("#player").hidden = true;
    return;
  }
  if (S.status === "recording") {
    S.status = "interrupted";
    await putSession(S);
  }
  document.title = S.title + " · " + t("app.name");
  $("#title").textContent = S.title;
  $("#meta").innerHTML =
    (S.course ? `<span class="chip sm">${esc(S.course)}</span> ` : "") +
    [dateStr(S.createdAt), hms(S.duration)].join(" · ");
  render();
  if (!parts().length) $("#player").innerHTML = `<span class="hint">${t("web.noAudio")}</span>`;
  else await loadPart(0);
  if (qs.has("i") || qs.has("t")) {
    const t = +qs.get("t") || 0;
    const l =
      S.lines.find((x) => x.i === +qs.get("i")) ||
      S.lines.reduce((a, x) => (x.start <= t + 0.05 ? x : a), S.lines[0]);
    const el = l && document.querySelector(`.ln[data-i="${+l.i}"]`);
    if (el) {
      el.classList.add("hl");
      el.scrollIntoView({ block: "center" });
      setTimeout(() => el.classList.remove("hl"), 6000);
    }
    if (l && parts().length) seek(l.start, false);
  }
})();
