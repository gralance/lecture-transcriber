import { $, esc, api, hms, findBuiltinMic, syncUiLang } from "/common.js";
import { t, applyI18n, serverMsg } from "/i18n.js";
applyI18n();
syncUiLang();
const P = new URLSearchParams(location.search),
  id = P.get("id");
let meta,
  ws,
  ctx,
  stream,
  node,
  zhOn = true,
  wakeLock = null;
let lines = [],
  queue = [],
  recording = false,
  stopping = false,
  sentSec = 0,
  baseSec = 0;
let showZh = localStorage.showZh !== "0",
  fs = +localStorage.fs || 17,
  follow = true;

const NOKEY = t("live.noKey");
const status = (t, warn) => {
  if (!t && !zhOn) {
    t = NOKEY;
    warn = true;
  }
  $("#status").textContent = t || "";
  $("#status").classList.toggle("warn", !!warn);
};

function lineEl(l) {
  const d = document.createElement("div");
  d.className = "ln" + (l.star ? " star" : "");
  d.dataset.i = l.i;
  d.innerHTML = `<div class="t">${hms(l.start)}</div><div class="c"><div class="en">${esc(l.en)}</div>${l.lang === "zh" ? "" : `<div class="zh ${l.zh ? "" : "wait"}">${!l.zh && zhOn ? t("live.translating") : esc(l.zh || "")}</div>`}</div><button class="ghost sbtn" title="${t("live.star")}">⭐</button>`;
  return d;
}
function addLine(l) {
  lines[l.i] = l;
  const old = document.querySelector(`.ln[data-i="${l.i}"]`);
  const el = lineEl(l);
  old ? old.replaceWith(el) : $("#list").insertBefore(el, $("#partial"));
  scroll();
}
function setZhPartial(i, text, provisional = false) {
  if (lines[i]?.zh) return;
  const el = document.querySelector(`.ln[data-i="${i}"] .zh`);
  if (el) {
    el.textContent = text;
    el.classList.toggle("wait", provisional);
    scroll();
  }
}
function setZh(i, text, ms) {
  if (lines[i]) lines[i].zh = text;
  const el = document.querySelector(`.ln[data-i="${i}"] .zh`);
  if (el) {
    el.textContent = text;
    el.classList.remove("wait");
    if (ms) {
      const s = document.createElement("small");
      s.className = "ms";
      s.textContent = ` ${ms} ms`;
      s.style.cssText = "color:var(--muted,#999);font-size:11px;margin-left:6px";
      el.append(s);
    }
  }
  scroll();
}
function scroll() {
  if (follow) $("#tx").scrollTop = $("#tx").scrollHeight;
}
$("#tx").addEventListener("scroll", () => {
  const tx = $("#tx");
  follow = tx.scrollHeight - tx.scrollTop - tx.clientHeight < 60;
  $("#jump").classList.toggle("show", !follow);
});
$("#jump").onclick = () => {
  follow = true;
  scroll();
  $("#jump").classList.remove("show");
};
function applyView() {
  $("#tx").style.setProperty("--fs", fs + "px");
  $("#tx").classList.toggle("hide-zh", !showZh);
  $("#bZh").textContent = t(showZh ? "view.zhOn" : "view.zhOff");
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
function star(i) {
  const l = lines[i];
  if (!l) return;
  l.star = !l.star;
  send({ type: "star", i, value: l.star });
  document.querySelector(`.ln[data-i="${i}"]`)?.classList.toggle("star", l.star);
}
$("#bStar").onclick = () => {
  const l = lines.findLast((x) => x);
  if (l) star(l.i);
};
$("#list").addEventListener("click", (e) => {
  const b = e.target.closest(".sbtn");
  if (b) star(+b.closest(".ln").dataset.i);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "s" && !e.metaKey && !e.ctrlKey && e.target.tagName !== "INPUT") $("#bStar").click();
});

function fillProv(c) {
  const locals = (c.localModels || [{ file: c.localModel, label: "Hunyuan-MT-7B" + t("live.localTag") }]).map(
    (m) => ["local:" + m.file, m.label, m.available !== false],
  );
  const opts = [
    ["openai", "GPT-6 Luna（OpenAI）", c.hasOpenaiKey],
    ...locals,
    ["claude", "Claude Haiku 5.5", c.hasAnthropicKey],
    ["custom", t("live.customOpt", { model: c.customModel || "?" }), c.customReady],
  ];
  const cur = c.provider === "local" ? "local:" + c.localModel : c.provider;
  $("#selProv").innerHTML = opts
    .filter(([v, , ok]) => ok || v === cur)
    .map(([v, t]) => `<option value="${esc(v)}" ${v === cur ? "selected" : ""}>${esc(t)}</option>`)
    .join("");
}
$("#selProv").onchange = async () => {
  const [provider, localModel] = $("#selProv").value.split(":");
  const c = await api("/api/config", {
    method: "POST",
    body: localModel ? { provider, localModel } : { provider },
  }).catch((e) => (status("⚠ " + serverMsg(e.message), true), null));
  if (c) {
    zhOn = c.hasKey;
    status(c.provider === "local" ? t("live.localStarting") : "");
    if (c.provider === "local") setTimeout(() => status(""), 6000);
  }
};

function send(m) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(m));
}
function connect() {
  ws = new WebSocket(`ws://${location.host}/live?id=${id}`);
  ws.binaryType = "arraybuffer";
  ws.onopen = () => {
    status("");
    while (queue.length && ws.readyState === 1) ws.send(queue.shift());
    if (stopping && !stopped) send({ type: "stop" });
  };
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.type === "partial") {
      $("#pen").textContent = m.text;
      if (!m.text) $("#pzh").textContent = "";
      scroll();
    } else if (m.type === "zh-live") {
      $("#pzh").textContent = m.text;
      scroll();
    } else if (m.type === "final") {
      const prov = $("#pzh").textContent;
      $("#pen").textContent = "";
      $("#pzh").textContent = "";
      addLine(m.line);
      if (prov && !m.line.zh) setZhPartial(m.line.i, prov, true);
    } else if (m.type === "zh-partial") setZhPartial(m.i, m.text);
    else if (m.type === "zh") setZh(m.i, m.text, m.ms);
    else if (m.type === "resume") {
      m.lines.forEach((l) => (!lines[l.i] || lines[l.i].en !== l.en) && addLine(l));
      if (m.sec && !sentSec) baseSec = m.sec;
    } else if (m.type === "stopped") onStopped();
    else if (m.type === "error") status("⚠ " + serverMsg(m.message), true);
  };
  ws.onclose = () => {
    if (!stopped) {
      status(t("live.reconnecting"), true);
      setTimeout(connect, 1000);
    }
  };
}

let src = null,
  micLabel = "",
  silent = { n: 0, peak: 0, done: false },
  reacquiring = false;
const MIC_ERR = {
  NoBuiltin: t("mic.noBuiltin"),
  NotAllowedError: t("mic.deniedMac"),
  SecurityError: t("mic.deniedShort"),
  NotReadableError: t("mic.busyP"),
  AbortError: t("mic.busyP"),
  NotFoundError: t("mic.noBuiltinShort"),
  OverconstrainedError: t("mic.noBuiltinShort"),
  Worklet: t("mic.worklet"),
};
async function openBuiltin() {
  const m = await findBuiltinMic();
  if (!m) throw Object.assign(new Error("no built-in mic"), { name: "NoBuiltin" });
  const { noiseSuppression = false } = await api("/api/config").catch(() => ({}));
  const s = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: { exact: m.deviceId },
      echoCancellation: false,
      noiseSuppression,
      autoGainControl: true,
      channelCount: 1,
    },
  });
  micLabel = m.label;
  return s;
}
function attach(s) {
  src?.disconnect();
  stream = s;
  src = ctx.createMediaStreamSource(s);
  src.connect(node);
  silent = { n: 0, peak: 0, done: false };
  s.getAudioTracks()[0].addEventListener("ended", () => {
    if (recording && !stopping) reacquire(t("mic.interrupted"));
  });
}
async function reacquire(why) {
  if (reacquiring) return;
  reacquiring = true;
  stream?.getTracks().forEach((t) => t.stop());
  for (let k = 0; recording && !stopping; k++) {
    status("⚠ " + t("mic.reopening", { why }), true);
    try {
      attach(await openBuiltin());
      status("✓ " + t("mic.reopened"));
      setTimeout(() => status(""), 4000);
      break;
    } catch (e) {
      status("⚠ " + t("mic.retrying", { msg: MIC_ERR[e.name] || e.message, name: e.name }), true);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  reacquiring = false;
}
function checkSilence(buf) {
  if (silent.done) return;
  const a = new Int16Array(buf);
  for (let i = 0; i < a.length; i++) {
    const v = Math.abs(a[i]);
    if (v > silent.peak) silent.peak = v;
  }
  if (++silent.n < 30) return;
  silent.done = true;
  if (silent.peak <= 2) {
    $("#status").innerHTML =
      `⚠ ${esc(t("mic.silent", { label: micLabel }))} <button id="bReMic">${t("mic.reopen")}</button>`;
    $("#status").classList.add("warn");
    $("#bReMic").onclick = () => reacquire(t("mic.reopenWhy"));
  }
}
function ovMsg(t) {
  $("#ovText").textContent = t;
}
const stopTracks = (s) => s?.getTracks().forEach((tr) => tr.stop());
const tagged = (message, name) => Object.assign(new Error(message), { name });

function ensureAudioContext() {
  if (!ctx || ctx.state === "closed") {
    ctx = new AudioContext({ sampleRate: 16000 });
    node = null;
  }
}

function onCapturedAudio(e) {
  checkSilence(e.data);
  sentSec += 0.1;
  if (ws?.readyState === 1 && !queue.length) ws.send(e.data);
  else if (queue.length < 6000) queue.push(e.data);
}

async function ensureCaptureNode(s) {
  if (node) return;
  try {
    await ctx.audioWorklet.addModule("/capture-worklet.js");
  } catch (e) {
    stopTracks(s);
    throw tagged(e.message, "Worklet");
  }
  node = new AudioWorkletNode(ctx, "capture");
  node.port.onmessage = onCapturedAudio;
}

async function openMicRunning() {
  ensureAudioContext();
  const resumed = ctx.resume().catch(() => {});
  const s = await openBuiltin();
  await Promise.race([resumed, new Promise((r) => setTimeout(r, 1000))]);
  if (ctx.state !== "running") {
    stopTracks(s);
    throw tagged("AudioContext 未啟動", "NeedGesture");
  }
  return s;
}

async function startRecording(s) {
  attach(s);
  recording = true;
  $("#ov").classList.remove("show");
  status(`🎙 ${micLabel}`);
  setTimeout(() => {
    if ($("#status").textContent.startsWith("🎙")) status("");
  }, 4000);
  try {
    wakeLock = await navigator.wakeLock.request("screen");
  } catch {}
}

const RETRYABLE = new Set(["NoBuiltin", "NotFoundError", "OverconstrainedError"]);

function startFailed(e) {
  stopTracks(stream);
  $("#ov").classList.add("show");
  $("#ovGo").disabled = false;
  if (e.name === "NeedGesture") return ovMsg(t("live.pressAgain"));
  if (RETRYABLE.has(e.name)) $("#ovGo").textContent = t("live.retry");
  ovMsg(`⚠ ${MIC_ERR[e.name] || t("mic.cannotUse", { msg: e.message })}（${e.name || "Error"}）`);
}

async function start() {
  $("#ovGo").disabled = true;
  $("#ovGo").textContent = t("live.go");
  ovMsg(t("mic.openingP"));
  try {
    const s = await openMicRunning();
    await ensureCaptureNode(s);
    await startRecording(s);
  } catch (e) {
    startFailed(e);
  }
}
document.addEventListener("visibilitychange", async () => {
  if (recording && document.visibilityState === "visible")
    try {
      wakeLock = await navigator.wakeLock.request("screen");
    } catch {}
});
setInterval(() => {
  if (recording) $("#clock").textContent = hms(baseSec + sentSec);
}, 250);
$("#ovGo").onclick = start;

let stopped = false;
$("#bStop").onclick = async () => {
  stopping = true;
  recording = false;
  $("#bStop").disabled = true;
  $("#bStop").textContent = t("live.finishing");
  stream?.getTracks().forEach((t) => t.stop());
  await ctx?.close().catch(() => {});
  wakeLock?.release().catch(() => {});
  $("#timer").style.display = "none";
  for (let k = 0; k < 50 && queue.length; k++) await new Promise((r) => setTimeout(r, 100));
  send({ type: "stop" });
};
async function onStopped() {
  stopped = true;
  location.href = "/session.html?id=" + id;
}
window.addEventListener("beforeunload", (e) => {
  if (recording) {
    e.preventDefault();
    e.returnValue = "";
  }
});

(async () => {
  applyView();
  try {
    meta = await api(`/api/sessions/${id}`);
  } catch {
    $("#ovTitle").textContent = t("session.notFound");
    $("#ovGo").hidden = true;
    $("#ov").classList.add("show");
    return;
  }
  if (meta.status === "done") return (location.href = "/session.html?id=" + id);
  document.title = `● ${meta.title} · ${t("app.name")}`;
  $("#title").textContent = meta.title;
  $("#meta").innerHTML = `<span class="chip sm">${esc(meta.course)}</span>`;
  (meta.lines || []).forEach(addLine);
  const st = await api("/api/status").catch(() => ({}));
  zhOn = !!st.translate?.hasKey;
  fillProv(st.translate || {});
  if (st.translate?.fallbackNote) status("⚠ " + serverMsg(st.translate.fallbackNote), true);
  if (!st.whisperReady) status(t("live.engineLoading"), true);
  else status("");
  connect();
  if (P.get("autostart")) {
    history.replaceState(null, "", "?id=" + id);
    await start();
  } else {
    $("#ovTitle").textContent = t(meta.lines?.length ? "live.resume" : "live.ready");
    $("#ov").classList.add("show");
  }
})();
