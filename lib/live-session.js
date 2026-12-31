import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { RATE, HALLUCINATION } from "./whisper-server.js";
import { isMostlyChinese, joinWords } from "./lang.js";
import { toTaiwan } from "./translate.js";
import { createLiveZh } from "./live-zh.js";

const MAX_WIN = +process.env.MAX_WIN || 10;
const MAX_BACKLOG = 60;
const STEP_MS = +process.env.STEP_MS || 80;
const SILENCE_RMS = 0.003;
const MAX_WORDS_PER_LINE = 60;
const DEBUG_STEP = !!process.env.DEBUG_STEP;
const SENTENCE_END = /(?:[.?!]["')]?|[。？！][」』]?)$/;

export const rms = (a) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return a.length ? Math.sqrt(s / a.length) / 32768 : 0;
};
export const wordKey = (w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export const looksLooped = (words) => /(\b.{6,}?\b)( \1){2,}/.test(words.map(wordKey).join(" "));
export function agreedPrefixLength(words, prev) {
  let k = 0;
  while (k < words.length && k < prev.length && wordKey(words[k]) === wordKey(prev[k])) k++;
  return k;
}
export function dropConfirmed(words, confirmedInWin, lastEnd) {
  if (!confirmedInWin.length) return words;
  const k1 = wordKey(confirmedInWin.at(-1)),
    k2 = confirmedInWin.length > 1 ? wordKey(confirmedInWin.at(-2)) : null;
  for (
    let j = Math.max(0, confirmedInWin.length - 4);
    j < Math.min(words.length, confirmedInWin.length + 3);
    j++
  ) {
    if (wordKey(words[j]) === k1 && (k2 === null || (j > 0 && wordKey(words[j - 1]) === k2)))
      return words.slice(j + 1);
  }
  return words.filter((w) => w.start >= lastEnd - 0.1);
}
export function lineText(words) {
  const en = joinWords(words.map((w) => w.text)).replace(/\b(\w+) \1\b/gi, "$1");
  return en.charAt(0).toUpperCase() + en.slice(1);
}

export async function finalizeRecording(store, dir, seconds) {
  await store.updateMeta(dir, (m) => {
    m.duration = Math.round(seconds);
    m.status = "done";
    m.endedAt = new Date().toISOString();
  });
  await store.writeExports(dir);
  const pcm = store.file(dir, "audio.pcm");
  if (!fs.existsSync(pcm) || fs.statSync(pcm).size === 0) return;
  await new Promise((res) =>
    execFile(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-f",
        "s16le",
        "-ar",
        String(RATE),
        "-ac",
        "1",
        "-i",
        pcm,
        "-c:a",
        "aac",
        "-b:a",
        "64k",
        store.file(dir, "audio.m4a"),
      ],
      (err) => {
        if (err) console.error(`[live] ${store.label(dir)} ffmpeg 轉檔失敗：`, err.message);
        else fs.rmSync(pcm, { force: true });
        res();
      },
    ),
  );
}

export class LiveSession {
  constructor(ws, dir, deps) {
    this.ws = ws;
    this.dir = dir;
    this.deps = deps;
    this.tag = `[live] ${deps.store.label(dir)}`;
    this.pcm = fs.createWriteStream(path.join(dir, "audio.pcm"), { flags: "a" });
    this.pcm.on("error", (e) => console.error(`${this.tag} 音檔寫入失敗：`, e.message));
    this.buf = new Int16Array(RATE * 40);
    this.bufLen = 0;
    this.bufStart = 0;
    this.prevRest = [];
    this.pendingWords = [];
    this.confirmedInWin = [];
    this.lines = [];
    this.closed = false;
    this.samples = 0;
    this.seenSamples = -1;
    this.resumeFromDisk();
    this.lastEnd = this.bufStart / RATE;
    this.liveZh = this.createLiveZh();
    for (const l of this.lines) if (!l.zh) deps.queueTranslation(dir, this.lines, l);
    console.log(
      `${this.tag} 開始${this.samples ? `（續錄，從 ${(this.samples / RATE).toFixed(0)} 秒）` : ""}`,
    );
    this.loop();
  }
  resumeFromDisk() {
    try {
      this.lines = JSON.parse(fs.readFileSync(path.join(this.dir, "transcript.json"), "utf8")).lines || [];
    } catch {}
    try {
      this.samples = this.bufStart = Math.floor(fs.statSync(path.join(this.dir, "audio.pcm")).size / 2);
    } catch {}
  }
  createLiveZh() {
    const { translator, getConfig } = this.deps;
    return createLiveZh({
      minWords: 3,
      minGapMs: 700,
      maxWaitMs: 700,
      canRun: () => translator.busy === 0,
      translate: (en) =>
        translator.translateOne(
          en,
          this.lines.slice(-2).map((x) => x.en),
        ),
      onText: (zh, en) => {
        if (!this.closed && getConfig().liveZh !== false) this.send({ type: "zh-live", text: zh, en });
      },
    });
  }

  push(int16) {
    if (this.closed) return;
    this.pcm.write(Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength));
    this.samples += int16.length;
    if (this.bufLen + int16.length > this.buf.length) {
      const nb = new Int16Array((this.bufLen + int16.length) * 2);
      nb.set(this.buf.subarray(0, this.bufLen));
      this.buf = nb;
    }
    this.buf.set(int16, this.bufLen);
    this.bufLen += int16.length;
    if (this.bufLen > RATE * MAX_BACKLOG) {
      this.dropTo(this.t0 + this.bufLen / RATE - MAX_BACKLOG / 2);
      this.forgetWindow();
    }
  }
  get t0() {
    return this.bufStart / RATE;
  }
  dropTo(abs) {
    const n = Math.min(this.bufLen, Math.max(0, Math.round((abs - this.t0) * RATE)));
    if (n <= 0) return;
    this.buf.copyWithin(0, n, this.bufLen);
    this.bufLen -= n;
    this.bufStart += n;
  }
  forgetWindow() {
    this.prevRest = [];
    this.confirmedInWin = [];
  }

  send(m) {
    try {
      this.ws.send(JSON.stringify(m));
    } catch {}
  }

  async loop() {
    while (!this.closed) {
      const t0 = Date.now();
      await this.step().catch((e) => {
        console.error(`${this.tag} 轉寫失敗：`, e.message);
        this.send({ type: "error", message: String(e.message || e) });
      });
      await new Promise((r) => setTimeout(r, Math.max(15, STEP_MS - (Date.now() - t0))));
    }
  }
  async step(final = false) {
    if (!this.deps.whisper.ready || this.bufLen < RATE * 0.3) return;
    if (!final && this.samples === this.seenSamples) return;
    this.seenSamples = this.samples;
    const win = this.buf.slice(0, this.bufLen);
    const dur = win.length / RATE,
      base = this.t0,
      end = base + dur;
    if (rms(win) < SILENCE_RMS) return this.onSilentWindow(dur);
    const t = Date.now();
    let words = (await this.deps.whisper.transcribe(win)).map((w) => ({
      text: w.text,
      start: base + w.start,
      end: base + w.end,
    }));
    const ms = Date.now() - t;
    if (this.closed && !final) return;
    if (looksLooped(words)) words = words.slice(0, Math.ceil(dur * 3.5));
    words = dropConfirmed(words, this.confirmedInWin, this.lastEnd);
    if (final) {
      this.confirm(words);
      this.flushPendingLine();
      return;
    }
    let k = agreedPrefixLength(words, this.prevRest);
    while (k > 0 && words[k - 1].end > end - 0.25) k--;
    this.confirm(words.slice(0, k));
    const rest = words.slice(k);
    this.prevRest = rest;
    this.trimWindow(dur, base, end);
    if (DEBUG_STEP)
      console.log(
        `[step] t=${end.toFixed(1)} win=${dur.toFixed(1)}s ${ms}ms +${k} :: ${this.partialText(rest)}`,
      );
    this.send({ type: "partial", text: this.partialText(rest), ms });
  }
  onSilentWindow(dur) {
    if (dur <= 2) return;
    this.dropTo(this.t0 + dur - 0.5);
    this.forgetWindow();
    this.send({ type: "partial", text: this.partialText([]) });
  }
  trimWindow(dur, base, end) {
    if (dur > MAX_WIN && this.lastEnd > base) {
      this.dropTo(Math.min(this.lastEnd, end - 3));
      this.confirmedInWin = [];
    } else if (dur > MAX_WIN + 5) {
      this.dropTo(end - 5);
      this.forgetWindow();
    }
  }
  confirm(words) {
    for (const w of words) {
      this.pendingWords.push(w);
      this.confirmedInWin.push(w);
      this.lastEnd = w.end;
      if (SENTENCE_END.test(w.text) || this.pendingWords.length > MAX_WORDS_PER_LINE) {
        this.flushPendingLine();
        this.dropTo(w.end);
        this.confirmedInWin = [];
      }
    }
    this.updateLiveZh();
  }
  updateLiveZh() {
    if (this.deps.getConfig().liveZh === false || !this.pendingWords.length) return;
    const en = this.partialText([]);
    if (isMostlyChinese(en)) this.liveZh.reset();
    else this.liveZh.update(en);
  }
  partialText(rest) {
    const t = joinWords([...this.pendingWords, ...rest].map((w) => w.text));
    return isMostlyChinese(t) ? toTaiwan(t) : t;
  }
  flushPendingLine() {
    this.emitLine(this.pendingWords);
    this.pendingWords = [];
  }
  emitLine(words) {
    if (!words.length) return;
    const en = lineText(words);
    if (HALLUCINATION.test(en)) return;
    const line = { i: this.lines.length, start: words[0].start, end: words.at(-1).end, en, zh: "" };
    if (isMostlyChinese(en)) {
      line.en = line.zh = toTaiwan(en);
      line.lang = "zh";
    }
    this.lines.push(line);
    this.liveZh.reset();
    this.send({ type: "final", line });
    if (line.lang !== "zh") this.deps.queueTranslation(this.dir, this.lines, line);
    this.save().catch((e) => console.error(`${this.tag} 存檔失敗：`, e.message));
  }

  setStar(i, v) {
    if (this.deps.isFrozen(this.dir)) return;
    if (this.lines[i]) {
      this.lines[i].star = !!v;
      this.saveSoon();
    }
  }
  saveSoon() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(
      () =>
        this.save()
          .then(() => this.done && this.deps.store.writeExports(this.dir))
          .catch((e) => console.error(`${this.tag} 存檔失敗：`, e.message)),
      1000,
    );
  }
  save() {
    const { store } = this.deps,
      data = { lines: this.lines };
    return store.withFile(this.dir, () => store.writeTranscript(this.dir, data));
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.liveZh.reset();
    try {
      await this.step(true);
    } catch (e) {
      console.error(`${this.tag} 最後一段轉寫失敗：`, e.message);
    }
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
