// 邊聽邊轉（字級 LocalAgreement-2）：一個錄音中的課堂 = 一個 LiveSession
// 每 ~0.1 秒把「還沒確認的音訊」整段重轉一次：
//   - 連續兩輪結果的共同字首 → 確認（committed），之後不再變
//   - 其餘 → partial（灰字，隨時可能修正）
// 確認的字累積成句，遇到 . ? ! 就成為一行 final；音訊視窗隨之往前裁，保持在 ~10 秒內 → 每輪推理 ~0.2 秒
//
// 送給瀏覽器的訊息：partial / final / zh-live（暫定譯文）/ zh / zh-partial（由翻譯工作送）/ resume / error
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { RATE, HALLUCINATION } from "./whisper-server.js";
import { isMostlyChinese, joinWords } from "./lang.js";
import { toTaiwan } from "./translate.js";
import { createLiveZh } from "./live-zh.js";

const MAX_WIN = +process.env.MAX_WIN || 10; // 秒：視窗超過就裁到最後確認處
const MAX_BACKLOG = 60;                      // 秒：whisper 跟不上時最多保留的音訊
const STEP_MS = +process.env.STEP_MS || 80;
const SILENCE_RMS = 0.003;
const MAX_WORDS_PER_LINE = 60;
const DEBUG_STEP = !!process.env.DEBUG_STEP;
const SENTENCE_END = /(?:[.?!]["')]?|[。？！][」』]?)$/;

export const rms = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return a.length ? Math.sqrt(s / a.length) / 32768 : 0; };
/** 比對用的詞：小寫、去標點；保留中文等非拉丁字（否則中文詞都變成空字串而被當成相同） */
export const wordKey = (w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** 同一段話重複 3 次以上 → 視為幻覺 */
export const looksLooped = (words) => /(\b.{6,}?\b)( \1){2,}/.test(words.map(wordKey).join(" "));
/** LocalAgreement-2：這一輪與上一輪的最長共同字首長度 */
export function agreedPrefixLength(words, prev) {
  let k = 0;
  while (k < words.length && k < prev.length && wordKey(words[k]) === wordKey(prev[k])) k++;
  return k;
}
/**
 * 去掉新結果開頭「已經確認過」的詞（confirmedInWin = 目前視窗裡已確認的詞）。
 * 先用最後兩個詞對齊；對不上再退回用時間判斷。
 */
export function dropConfirmed(words, confirmedInWin, lastEnd) {
  if (!confirmedInWin.length) return words;
  const k1 = wordKey(confirmedInWin.at(-1)), k2 = confirmedInWin.length > 1 ? wordKey(confirmedInWin.at(-2)) : null;
  for (let j = Math.max(0, confirmedInWin.length - 4); j < Math.min(words.length, confirmedInWin.length + 3); j++) {
    if (wordKey(words[j]) === k1 && (k2 === null || (j > 0 && wordKey(words[j - 1]) === k2))) return words.slice(j + 1);
  }
  return words.filter((w) => w.start >= lastEnd - 0.1);
}
/** 一句確認的詞 → 顯示用文字（去掉 whisper 常見的重複詞、句首大寫） */
export function lineText(words) {
  const en = joinWords(words.map((w) => w.text)).replace(/\b(\w+) \1\b/gi, "$1");
  return en.charAt(0).toUpperCase() + en.slice(1);
}

/** 錄音結束：寫 meta、更新 .md、把 audio.pcm 轉成 audio.m4a */
export async function finalizeRecording(store, dir, seconds) {
  await store.updateMeta(dir, (m) => { m.duration = Math.round(seconds); m.status = "done"; m.endedAt = new Date().toISOString(); });
  await store.writeExports(dir);
  const pcm = store.file(dir, "audio.pcm");
  if (!fs.existsSync(pcm) || fs.statSync(pcm).size === 0) return;
  await new Promise((res) => execFile("ffmpeg", ["-y", "-loglevel", "error", "-f", "s16le", "-ar", String(RATE), "-ac", "1", "-i", pcm, "-c:a", "aac", "-b:a", "64k", store.file(dir, "audio.m4a")],
    (err) => { if (err) console.error(`[live] ${store.label(dir)} ffmpeg 轉檔失敗：`, err.message); else fs.rmSync(pcm, { force: true }); res(); }));
}

/**
 * deps: {
 *   store, whisper: {ready, transcribe}, translator: {busy, translateOne}, getConfig,
 *   queueTranslation(dir, lines, line), isFrozen(dir), onClosed(session)
 * }
 */
export class LiveSession {
  constructor(ws, dir, deps) {
    this.ws = ws; this.dir = dir; this.deps = deps;
    this.tag = `[live] ${deps.store.label(dir)}`;
    this.pcm = fs.createWriteStream(path.join(dir, "audio.pcm"), { flags: "a" });
    this.pcm.on("error", (e) => console.error(`${this.tag} 音檔寫入失敗：`, e.message));
    this.buf = new Int16Array(RATE * 40); this.bufLen = 0; this.bufStart = 0; // 音訊視窗（絕對樣本起點 bufStart）
    this.prevRest = [];        // 上一輪未確認的詞（絕對時間）
    this.pendingWords = [];    // 已確認、但句子還沒結束的詞
    this.confirmedInWin = [];  // 目前音訊視窗裡、已確認的詞
    this.lines = [];
    this.closed = false;
    this.samples = 0;          // 收到的總樣本數（= 錄音長度）
    this.seenSamples = -1;     // 上一輪轉寫時的 samples
    this.resumeFromDisk();
    this.lastEnd = this.bufStart / RATE; // 最後一個已確認詞的結束時間（絕對秒）
    this.liveZh = this.createLiveZh();
    for (const l of this.lines) if (!l.zh) deps.queueTranslation(dir, this.lines, l); // 續錄：補翻之前沒翻到的
    console.log(`${this.tag} 開始${this.samples ? `（續錄，從 ${(this.samples / RATE).toFixed(0)} 秒）` : ""}`);
    this.loop();
  }
  /** 中斷後續錄：接著原本的逐字稿與音檔時間往下 */
  resumeFromDisk() {
    try { this.lines = JSON.parse(fs.readFileSync(path.join(this.dir, "transcript.json"), "utf8")).lines || []; } catch {}
    try { this.samples = this.bufStart = Math.floor(fs.statSync(path.join(this.dir, "audio.pcm")).size / 2); } catch {}
  }
  /** 講話時即時中文（暫定譯文）：翻譯已確認、但句子還沒結束的英文；只推給頁面、不存檔。正式翻譯佇列有工作時先讓路 */
  createLiveZh() {
    const { translator, getConfig } = this.deps;
    return createLiveZh({
      minWords: 3, minGapMs: 700, maxWaitMs: 700,
      canRun: () => translator.busy === 0,
      translate: (en) => translator.translateOne(en, this.lines.slice(-2).map((x) => x.en)),
      onText: (zh, en) => { if (!this.closed && getConfig().liveZh !== false) this.send({ type: "zh-live", text: zh, en }); },
    });
  }

  // ---------- 音訊 ----------
  push(int16) {
    if (this.closed) return; // 結束中 / 已結束：音檔串流已關閉，再寫會丟出 write after end
    this.pcm.write(Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength));
    this.samples += int16.length;
    if (this.bufLen + int16.length > this.buf.length) { const nb = new Int16Array((this.bufLen + int16.length) * 2); nb.set(this.buf.subarray(0, this.bufLen)); this.buf = nb; }
    this.buf.set(int16, this.bufLen); this.bufLen += int16.length;
    // whisper 還沒就緒 / 一直失敗時視窗不會被裁，100 分鐘會累積數百 MB：只保留最後 MAX_BACKLOG 秒
    if (this.bufLen > RATE * MAX_BACKLOG) { this.dropTo(this.t0 + this.bufLen / RATE - MAX_BACKLOG / 2); this.forgetWindow(); }
  }
  get t0() { return this.bufStart / RATE; }
  /** 丟掉 abs 秒之前的音訊 */
  dropTo(abs) {
    const n = Math.min(this.bufLen, Math.max(0, Math.round((abs - this.t0) * RATE)));
    if (n <= 0) return;
    this.buf.copyWithin(0, n, this.bufLen); this.bufLen -= n; this.bufStart += n;
  }
  /** 視窗被硬裁之後，上一輪的對齊資訊都不能用了 */
  forgetWindow() { this.prevRest = []; this.confirmedInWin = []; }

  send(m) { try { this.ws.send(JSON.stringify(m)); } catch {} }

  // ---------- 轉寫回圈 ----------
  async loop() {
    while (!this.closed) {
      const t0 = Date.now();
      await this.step().catch((e) => { console.error(`${this.tag} 轉寫失敗：`, e.message); this.send({ type: "error", message: String(e.message || e) }); });
      await new Promise((r) => setTimeout(r, Math.max(15, STEP_MS - (Date.now() - t0))));
    }
  }
  async step(final = false) {
    if (!this.deps.whisper.ready || this.bufLen < RATE * 0.3) return;
    if (!final && this.samples === this.seenSamples) return; // 沒有新音訊就不重算
    this.seenSamples = this.samples;
    const win = this.buf.slice(0, this.bufLen);
    const dur = win.length / RATE, base = this.t0, end = base + dur;
    if (rms(win) < SILENCE_RMS) return this.onSilentWindow(dur);
    const t = Date.now();
    let words = (await this.deps.whisper.transcribe(win)).map((w) => ({ text: w.text, start: base + w.start, end: base + w.end }));
    const ms = Date.now() - t;
    if (this.closed && !final) return;
    if (looksLooped(words)) words = words.slice(0, Math.ceil(dur * 3.5));
    words = dropConfirmed(words, this.confirmedInWin, this.lastEnd);
    if (final) { this.confirm(words); this.flushPendingLine(); return; }
    let k = agreedPrefixLength(words, this.prevRest);
    while (k > 0 && words[k - 1].end > end - 0.25) k--; // 最後一個詞若離音訊尾端太近（可能被截斷），不確認
    this.confirm(words.slice(0, k));
    const rest = words.slice(k);
    this.prevRest = rest;
    this.trimWindow(dur, base, end);
    if (DEBUG_STEP) console.log(`[step] t=${end.toFixed(1)} win=${dur.toFixed(1)}s ${ms}ms +${k} :: ${this.partialText(rest)}`);
    this.send({ type: "partial", text: this.partialText(rest), ms });
  }
  /** 整段幾乎靜音：超過 2 秒就只留最後 0.5 秒 */
  onSilentWindow(dur) {
    if (dur <= 2) return;
    this.dropTo(this.t0 + dur - 0.5); this.forgetWindow();
    this.send({ type: "partial", text: this.partialText([]) });
  }
  /** 視窗太長（一直沒句點）：裁到最後確認處；連確認都沒有就硬裁 */
  trimWindow(dur, base, end) {
    if (dur > MAX_WIN && this.lastEnd > base) { this.dropTo(Math.min(this.lastEnd, end - 3)); this.confirmedInWin = []; }
    else if (dur > MAX_WIN + 5) { this.dropTo(end - 5); this.forgetWindow(); }
  }
  confirm(words) {
    for (const w of words) {
      this.pendingWords.push(w); this.confirmedInWin.push(w); this.lastEnd = w.end;
      if (SENTENCE_END.test(w.text) || this.pendingWords.length > MAX_WORDS_PER_LINE) { this.flushPendingLine(); this.dropTo(w.end); this.confirmedInWin = []; }
    }
    this.updateLiveZh();
  }
  updateLiveZh() {
    if (this.deps.getConfig().liveZh === false || !this.pendingWords.length) return;
    const en = this.partialText([]);
    if (isMostlyChinese(en)) this.liveZh.reset(); else this.liveZh.update(en); // 講中文時不需要暫定譯文
  }
  partialText(rest) { const t = joinWords([...this.pendingWords, ...rest].map((w) => w.text)); return isMostlyChinese(t) ? toTaiwan(t) : t; }
  flushPendingLine() { this.emitLine(this.pendingWords); this.pendingWords = []; }
  emitLine(words) {
    if (!words.length) return;
    const en = lineText(words);
    if (HALLUCINATION.test(en)) return;
    const line = { i: this.lines.length, start: words[0].start, end: words.at(-1).end, en, zh: "" };
    // 自動多語言：講中文的句子直接顯示（轉臺灣繁體），不用翻譯；en 欄位存原文
    if (isMostlyChinese(en)) { line.en = line.zh = toTaiwan(en); line.lang = "zh"; }
    this.lines.push(line);
    this.liveZh.reset();
    this.send({ type: "final", line });
    if (line.lang !== "zh") this.deps.queueTranslation(this.dir, this.lines, line); // 立刻送去翻譯（不等待）
    this.save().catch((e) => console.error(`${this.tag} 存檔失敗：`, e.message));
  }

  // ---------- 存檔 ----------
  setStar(i, v) { if (this.deps.isFrozen(this.dir)) return; if (this.lines[i]) { this.lines[i].star = !!v; this.saveSoon(); } }
  saveSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save().then(() => this.done && this.deps.store.writeExports(this.dir))
      .catch((e) => console.error(`${this.tag} 存檔失敗：`, e.message)), 1000);
  }
  save() {
    const { store } = this.deps, data = { lines: this.lines };
    return store.withFile(this.dir, () => store.writeTranscript(this.dir, data));
  }
  async close() {
    if (this.closed) return;
    this.closed = true; this.liveZh.reset();
    try { await this.step(true); } catch (e) { console.error(`${this.tag} 最後一段轉寫失敗：`, e.message); }
    this.flushPendingLine();
    clearTimeout(this.saveTimer);
    await new Promise((r) => this.pcm.end(r));
    await this.save();
    await finalizeRecording(this.deps.store, this.dir, this.samples / RATE);
    this.done = true;
    console.log(`${this.tag} 結束：${this.lines.length} 句，${(this.samples / RATE).toFixed(0)} 秒`);
    this.deps.onClosed(this);
  }
}
