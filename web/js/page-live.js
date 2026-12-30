// live.html 的頁面程式（從 HTML 移出，讓 CSP 可以禁止 inline script）
import { $, esc, hms, isIOS, getKey } from './common.js';
import { getSession, putSession, putChunk } from './db.js';
import { Transcriber } from './realtime.js';
import { Assembler } from './sentences.js';
import { TranslateQueue } from './translate-queue.js';
import { createLiveZh } from './live-zh.js';
import { translate } from './openai.js';
import { isMostlyChinese, joinWords } from './lang.js';
import { t, applyI18n } from './i18n.js';
applyI18n();
// 臺灣繁體轉換（只在自動多語言模式、第一次遇到中文時才從 CDN 載入；失敗就保留原文）
let toTW = null;
const loadTW = () => (toTW ||= import('./vendor/opencc-cn2t.js').then((m) => m.Converter({ from: 'cn', to: 'twp' })).catch(() => (s) => s));

const id = new URLSearchParams(location.search).get('id');
let S, tr, ctx, stream, node, rec, wakeLock = null, part = -1, seq = 0, recording = false, stopping = false, chunkSaves = [];
let asm = new Assembler(), partial = '';
let showZh = localStorage.showZh !== '0', fs = +localStorage.fs || 18, follow = true;
const ios = isIOS();

let stTimer;
const status = (t, warn) => { $('#status').textContent = t || ''; $('#status').classList.toggle('warn', !!warn); };

// ---------- 畫面 ----------
function lineEl(l) {
  const d = document.createElement('div');
  d.className = 'ln' + (l.star ? ' star' : ''); d.dataset.i = l.i;
  d.innerHTML = `<div class="t">${hms(l.start)}</div><div class="c"><div class="en">${esc(l.en)}</div>${l.lang === 'zh' ? '' : `<div class="zh ${l.zh ? '' : 'wait'}">${l.zh ? esc(l.zh) : t('live.translating')}</div>`}</div><button class="ghost sbtn" title="${t('live.star')}">⭐</button>`;
  return d;
}
function addLine(l) { $('#list').insertBefore(lineEl(l), $('#partial')); scroll(); }
function setZh(l) { const el = document.querySelector(`.ln[data-i="${l.i}"] .zh`); if (el) { el.textContent = l.zh; el.classList.remove('wait'); } scroll(); }
/** 顯示還沒成句的英文（灰字），並送去做暫定中文 */
function showPartial() {
  const text = [asm.pending, partial].filter(Boolean).join(' ');
  $('#pen').textContent = text;
  if (isMostlyChinese(text)) { liveZh.reset(); $('#pzh').textContent = ''; } // 講中文時不需要暫定譯文
  else liveZh.update(text);
  if (!text) $('#pzh').textContent = '';
  $('#partial .t').textContent = text ? hms(curSec()) : '';
  scroll();
}
function scroll() { if (follow) $('#tx').scrollTop = $('#tx').scrollHeight; }
$('#tx').addEventListener('scroll', () => { const t = $('#tx'); follow = t.scrollHeight - t.scrollTop - t.clientHeight < 80; $('#jump').classList.toggle('show', !follow); });
$('#jump').onclick = () => { follow = true; scroll(); $('#jump').classList.remove('show'); };
function applyView() { $('#tx').style.setProperty('--fs', fs + 'px'); $('#tx').classList.toggle('hide-zh', !showZh); $('#bZh').textContent = t(showZh ? 'view.zhOn' : 'view.zhOff'); }
$('#bSmall').onclick = () => { fs = Math.max(13, fs - 1); localStorage.fs = fs; applyView(); };
$('#bBig').onclick = () => { fs = Math.min(32, fs + 2); localStorage.fs = fs; applyView(); };
$('#bZh').onclick = () => { showZh = !showZh; localStorage.showZh = showZh ? '1' : '0'; applyView(); };
function star(i) { const l = S.lines[i]; if (!l) return; l.star = !l.star; document.querySelector(`.ln[data-i="${i}"]`)?.classList.toggle('star', l.star); save(); }
$('#bStar').onclick = () => { const l = S.lines.at(-1); if (l) star(l.i); };
$('#list').addEventListener('click', (e) => { const b = e.target.closest('.sbtn'); if (b) star(+b.closest('.ln').dataset.i); });
document.addEventListener('keydown', (e) => { if (e.key === 's' && !e.metaKey && !e.ctrlKey) $('#bStar').click(); });

// ---------- 儲存（IndexedDB） ----------
let saveT;
function save(now) { clearTimeout(saveT); const go = () => { S.duration = Math.max(S.duration || 0, curSec()); putSession(S); }; now ? go() : (saveT = setTimeout(go, 800)); }
const curSec = () => (tr ? tr.sec : S?.duration || 0);

// ---------- 翻譯 ----------
const tq = new TranslateQueue({
  onDone: (l, zh) => { l.zh = zh; setZh(l); save(); },
  onError: (e, fatal) => status('⚠ ' + (fatal ? t('web.translateStopped') : t('web.oneFailed', { msg: e.message })), true),
});
// 講話時即時中文（暫定譯文，不存檔）：每 ≥1 秒且多 ≥3 個詞才翻一次目前未完成的句子，同時最多一個請求
const liveZh = createLiveZh({
  minWords: 3, minGapMs: 1000, maxWaitMs: Infinity,
  canRun: () => tq.busy === 0,
  translate: (en) => translate(en, S.lines.at(-1)?.en || ''),
  onText: (zh) => { $('#pzh').textContent = zh; scroll(); },
});
liveZh.setEnabled(localStorage.liveZh !== '0');
function emit(sentences) {
  if (sentences.length) { liveZh.reset(); $('#pzh').textContent = ''; }
  for (const s of sentences) {
    const prev = S.lines.at(-1);
    const l = { i: S.lines.length, en: s.en, zh: '', start: s.start, end: s.end, star: false };
    if (isMostlyChinese(l.en)) { // 自動多語言：講中文的句子直接顯示，不用翻譯
      l.en = l.zh = joinWords(l.en.split(' ')); l.lang = 'zh';
      S.lines.push(l); addLine(l);
      loadTW().then((tw) => { l.en = l.zh = tw(l.en); const el = document.querySelector(`.ln[data-i="${l.i}"] .en`); if (el) el.textContent = l.en; save(); });
      continue;
    }
    S.lines.push(l); addLine(l); tq.add(l, prev?.en || '');
  }
  if (sentences.length) save();
}

// ---------- 錄音 ----------
const MIC_ERR = {
  NotAllowedError: t(ios ? 'mic.deniedIOS' : 'mic.deniedW'),
  NotFoundError: t('mic.notFound'), OverconstrainedError: t('mic.selectedNotFound'),
  NotReadableError: t('mic.busyW'),
  SecurityError: t('mic.needHttps'), NoKey: t('mic.noKeyGoSettings'),
};
function pickMime() {
  for (const m of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']) if (window.MediaRecorder?.isTypeSupported?.(m)) return m;
  return '';
}
async function start() {
  if (!getKey()) return ovMsg('⚠ ' + MIC_ERR.NoKey);
  if (!navigator.mediaDevices?.getUserMedia) return ovMsg('⚠ ' + t('mic.unsupported'));
  $('#ovGo').disabled = true; ovMsg(t('mic.opening'));
  try {
    // 在點擊當下建立 / resume AudioContext（iOS 要求使用者手勢）
    ctx = new AudioContext();
    const resumed = ctx.resume();
    const micId = !ios && localStorage.micId;
    // 瀏覽器降噪預設關閉（OpenAI 端已有 far_field 降噪）；設定裡可開
    const audio = { echoCancellation: false, noiseSuppression: localStorage.noiseSuppression === '1', autoGainControl: true, channelCount: 1, ...(micId ? { deviceId: { exact: micId } } : {}) };
    stream = await navigator.mediaDevices.getUserMedia({ audio });
    await resumed;
    await ctx.audioWorklet.addModule('capture-worklet.js');
    node = new AudioWorkletNode(ctx, 'capture');
    const src = ctx.createMediaStreamSource(stream);
    src.connect(node);
    // 不輸出到喇叭，但要接到 destination 才會持續處理（用靜音的 gain）
    const mute = ctx.createGain(); mute.gain.value = 0; node.connect(mute).connect(ctx.destination);

    // 即時轉寫
    const base = S.duration || 0;
    tr = new Transcriber({
      onPartial: (t) => { partial = t; showPartial(); },
      onFinal: ({ text, start, end }) => { emit(asm.push(text, start, end)); showPartial(); },
      onIdle: () => { emit(asm.flush(curSec())); showPartial(); },
      onStatus: (t, w) => status(t, w),
      onFatal: (e) => { status('⚠ ' + t('rt.fatal', { msg: e.status === 401 ? t('web.keyInvalidApi') : e.message }), true); },
    });
    tr.setBase(base);
    node.port.onmessage = (e) => { if (recording) tr.audio(e.data.pcm, e.data.rms); };
    await tr.connect();

    // 錄音檔（每次開始 / 繼續都是一段 part，播放時依時間軸接起來）
    const mime = pickMime();
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    S.audioParts ||= [];
    part = S.audioParts.length; seq = 0;
    S.audioParts.push({ offset: base, mime: rec.mimeType || mime || 'audio/mp4' });
    const myPart = part;
    rec.ondataavailable = (e) => { if (e.data?.size) chunkSaves.push(putChunk(id, myPart, seq++, e.data)); };
    rec.start(5000);

    stream.getAudioTracks()[0].addEventListener('ended', () => { if (recording && !stopping) interrupted(t('mic.systemInterrupted')); });
    recording = true; S.status = 'recording'; save(true);
    $('#ov').classList.remove('show'); $('#timer').hidden = false; $('#bStop').disabled = false;
    const label = stream.getAudioTracks()[0]?.label;
    status(label ? '🎙 ' + label : ''); clearTimeout(stTimer); stTimer = setTimeout(() => { if ($('#status').textContent.startsWith('🎙')) status(''); }, 4000);
    keepAwake();
  } catch (e) {
    await teardown();
    $('#ovGo').disabled = false;
    ovMsg(`⚠ ${MIC_ERR[e.name] || t('mic.cannotStart', { msg: e.message })}（${e.name || 'Error'}）`);
    $('#ov').classList.add('show');
  }
}
async function keepAwake() { try { if ('wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen'); } catch {} }
/** 停掉麥克風、錄音檔、轉寫連線（不結束這堂課） */
async function teardown() {
  recording = false;
  if (tr) { await tr.stop().catch(() => {}); }
  emit(asm.flush(curSec())); partial = ''; showPartial();
  if (tr) S.duration = Math.max(S.duration || 0, tr.sec);
  tr = null;
  if (rec && rec.state !== 'inactive') { const done = new Promise((r) => rec.addEventListener('stop', r, { once: true })); rec.stop(); await Promise.race([done, new Promise((r) => setTimeout(r, 2000))]); }
  rec = null;
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  await ctx?.close().catch(() => {}); ctx = null;
  wakeLock?.release().catch(() => {}); wakeLock = null;
  await Promise.allSettled(chunkSaves); chunkSaves = [];
  $('#timer').hidden = true;
}
/** iOS 鎖螢幕 / 切 App / 來電：系統會停掉麥克風。保留已轉寫內容，回來後點一下繼續 */
async function interrupted(why) {
  if (!recording || stopping) return;
  await teardown(); save(true);
  $('#ovTitle').textContent = t('web.paused');
  ovMsg(t('web.pausedText', { why }));
  $('#ovGo').textContent = t('live.goResume'); $('#ovGo').disabled = false; $('#ovFinish').hidden = false;
  $('#ov').classList.add('show');
}
document.addEventListener('visibilitychange', () => {
  if (!recording) return;
  if (document.visibilityState === 'visible') {
    keepAwake();
    // iOS 回到前景時麥克風或 AudioContext 可能已被停掉
    const trk = stream?.getAudioTracks()[0];
    if (!trk || trk.readyState === 'ended' || trk.muted || ctx?.state !== 'running') ctx?.resume().catch(() => {}).finally(() => {
      if (stream?.getAudioTracks()[0]?.readyState === 'ended' || ctx?.state !== 'running') interrupted(t('web.leftPage'));
    });
  }
});
function ovMsg(t) { $('#ovText').textContent = t; }
setInterval(() => { if (recording) { $('#clock').textContent = hms(curSec()); } }, 250);
setInterval(() => { if (recording) save(true); }, 5000);
$('#ovGo').onclick = start;

async function finish() {
  stopping = true;
  $('#bStop').disabled = true; $('#bStop').textContent = t('live.finishing'); $('#ovFinish').disabled = true;
  await teardown();
  status(t('web.waitLast'));
  await tq.idle(8000);
  S.status = 'done'; save(true);
  await new Promise((r) => setTimeout(r, 200));
  location.href = 'session.html?id=' + id;
}
$('#bStop').onclick = finish;
$('#ovFinish').onclick = finish;
window.addEventListener('beforeunload', (e) => { if (recording) { save(true); e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('pagehide', () => { if (recording) save(true); });

// ---------- 啟動 ----------
(async () => {
  applyView();
  S = await getSession(id);
  if (!S) { $('#ovTitle').textContent = t('session.notFound'); $('#ovGo').hidden = true; return; }
  if (S.status === 'done') return (location.href = 'session.html?id=' + id);
  document.title = `● ${S.title} · ${t('app.name')}`;
  $('#title').textContent = S.title; $('#meta').innerHTML = S.course ? `<span class="chip sm">${esc(S.course)}</span>` : '';
  S.lines.forEach((l) => addLine(l));
  for (const l of S.lines) if (!l.zh) tq.add(l, S.lines[l.i - 1]?.en || '');
  $('#iosWarn').hidden = !ios;
  $('#micHint').textContent = t(ios ? 'mic.hintIOS' : localStorage.micId ? 'mic.hintSelected' : 'mic.hintDefault');
  if (!window.isSecureContext) ovMsg('⚠ ' + t('mic.needHttpsLocal'));
  if (S.lines.length || S.duration) { $('#ovTitle').textContent = t('live.resume'); $('#ovGo').textContent = t('live.goResume'); $('#ovFinish').hidden = false; }
})();
