// 課堂逐字稿：本地伺服器
// - 託管網頁（public/）
// - 啟動 whisper.cpp 的 whisper-server（模型常駐 GPU）
// - WebSocket /live：接收瀏覽器 16kHz PCM，邊聽邊轉（LocalAgreement），回傳 partial / final
// - 檔案存於 ~/Lectures/<課程>/<日期 名稱>/
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { refineSession } from "./lib/refine.js";
import { exportSession } from "./lib/export.js";
import { searchAll } from "./lib/search.js";
import { getConfig, saveConfig, publicConfig } from "./lib/config.js";
import { createTranslator, toTaiwan } from "./lib/translate.js";
import { isMostlyChinese, joinWords, startsCJK, endsCJK } from "./lib/lang.js";
import { createLiveZh } from "./lib/live-zh.js";
import { createLlama } from "./lib/llama.js";
import { parseByteRange, isInside } from "./lib/http-util.js";

// 原子寫入；課堂資料夾若已被刪除（例如刪除課堂時背景翻譯還在寫），安靜略過而不是讓整個伺服器崩潰
async function atomicWrite(f, data) {
  try { await fsp.writeFile(f + ".tmp", data); await fsp.rename(f + ".tmp", f); }
  catch (e) { if (e.code === "ENOENT") return; throw e; }
}

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 5317;
const WPORT = PORT + 1;
const ROOT = process.env.LECTURES_DIR || path.join(os.homedir(), "Lectures");
const MODEL = process.env.WHISPER_MODEL || path.join(DIR, "models", "ggml-large-v3-turbo.bin");
const RATE = 16000;

fs.mkdirSync(ROOT, { recursive: true });

// ---------------- whisper-server ----------------
let whisperReady = false;
function startWhisper() {
  const p = spawn("whisper-server", ["-m", MODEL, "--host", "127.0.0.1", "--port", String(WPORT), "-l", "en", "-t", String(process.env.WHISPER_THREADS || 8), "-nf", "-sns", "-nlp"], { stdio: ["ignore", "ignore", "pipe"] });
  whisperProc = p;
  p.stderr.on("data", (d) => { if (process.env.DEBUG) process.stderr.write(d); });
  // 就緒判定：輪詢 /health（模型載入完成後回 {"status":"ok"}）
  const poll = setInterval(async () => {
    try { const r = await fetch(`http://127.0.0.1:${WPORT}/health`); if (r.ok) { whisperReady = true; clearInterval(poll); console.log("[whisper] 模型已就緒"); warmup(); } } catch {}
  }, 500);
  // 找不到執行檔等啟動失敗會發 error（不一定有 exit）；沒有監聽的話整個伺服器會崩潰
  let restarted = false;
  const restart = (why) => { clearInterval(poll); whisperReady = false; if (shuttingDown || restarted) return; restarted = true; console.error(`[whisper] ${why}，3 秒後重啟`); setTimeout(startWhisper, 3000); };
  p.on("error", (e) => restart(`無法啟動：${e.message}`));
  p.on("exit", (c) => restart(`結束 (${c})`));
}
let whisperProc, shuttingDown = false;
const shutdown = () => { shuttingDown = true; try { whisperProc?.kill(); } catch {} process.exit(0); }; // exit 時也會關掉 llama-server
process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
process.on("exit", () => { try { whisperProc?.kill(); } catch {} });
async function warmup() { try { await whisper(new Int16Array(RATE)); } catch {} }
startWhisper();

function wav(int16) {
  const b = Buffer.alloc(44 + int16.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + int16.length * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36);
  b.writeUInt32LE(int16.length * 2, 40);
  Buffer.from(int16.buffer, int16.byteOffset, int16.length * 2).copy(b, 44);
  return b;
}

async function whisper(int16, prompt) {
  const fd = new FormData();
  fd.append("file", new Blob([wav(int16)], { type: "audio/wav" }), "a.wav");
  fd.append("response_format", "verbose_json");
  fd.append("temperature", "0");
  fd.append("language", getConfig().language === "auto" ? "auto" : "en"); // 設定「語言」：只聽英文（預設）/ 自動多語言
  if (prompt) fd.append("prompt", prompt);
  // 關鍵加速：encoder 只算實際音長，不補滿 30 秒（1500 = 30 秒）。
  // 太小會讓 Whisper 幻覺、無限重複，實測下限 512（約 10 秒）才穩。
  fd.append("audio_ctx", String(Math.min(1500, Math.ceil(Math.max(512, (int16.length / RATE) * 50 + 200) / 64) * 64)));
  const r = await fetch(`http://127.0.0.1:${WPORT}/inference`, { method: "POST", body: fd, signal: AbortSignal.timeout(30000) }); // whisper-server 卡住時不要讓轉寫回圈永遠停住
  if (!r.ok) throw new Error(`whisper ${r.status}`);
  const j = await r.json();
  // 拆成「詞」：whisper.cpp 的 words 是 token，開頭沒空格的要併到前一個詞
  const words = [];
  for (const s of j.segments || []) {
    if (s.no_speech_prob > 0.8 && HALLU.test(String(s.text).trim())) continue;
    for (const w of s.words || []) {
      const t = String(w.word ?? "");
      if (!t.trim() || /^\s*\[/.test(t)) continue;
      // 開頭沒空格的 token 併到前一個詞；但中文字各自成詞（中文沒有空格，否則整句會變一個詞）
      if (words.length && !/^\s/.test(t) && !(startsCJK(t) && endsCJK(words.at(-1).text))) { const p = words.at(-1); p.text += t; p.end = +w.end; }
      else words.push({ text: t.trim(), start: +w.start, end: +w.end });
    }
  }
  return words;
}

// Whisper 在靜音上常見的幻覺句
const HALLU = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|bye\.?|hmm+\.?|um+\.?|uh+\.?|\.+|♪+)$/i;
const rms = (a, from = 0) => { let s = 0, n = 0; for (let i = Math.max(0, from); i < a.length; i++) { s += a[i] * a[i]; n++; } return n ? Math.sqrt(s / n) / 32768 : 0; };
const key = (w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""); // 保留中文等非拉丁字（否則中文詞都變成空字串而被當成相同）
const ENDS = /(?:[.?!]["')]?|[。？！][」』]?)$/;
// 同一段話重複 3 次以上 → 視為幻覺
const looped = (ws) => { const t = ws.map(key).join(" "); return /(\b.{6,}?\b)( \1){2,}/.test(t); };

// ---------------- 邊聽邊轉（字級 LocalAgreement-2） ----------------
// ---------------- 中文翻譯（伺服器端 LLM，與轉寫並行） ----------------
const llama = createLlama({ port: PORT + 2, model: () => path.resolve(DIR, "models", getConfig().localModel) });
const tr = createTranslator({ getConfig, ensureLocal: () => llama.ensure() });
// 本地模型只在選用時執行；切走就關掉（釋放約 5 GB 記憶體）
function syncLocal() { if (getConfig().provider === "local" && !process.env.TRANSLATE_MOCK) llama.ensure().catch((e) => console.error("[llama]", e.message)); else llama.stop(); }
process.on("exit", () => llama.stop());
const fileLocks = new Map(); // dir -> Promise（同一檔案的讀改寫依序進行）
function withFile(dir, fn) { const p = (fileLocks.get(dir) || Promise.resolve()).then(fn, fn); fileLocks.set(dir, p.catch(() => {})); return p; }
const exportT = new Map();
function exportsSoon(dir) { clearTimeout(exportT.get(dir)); exportT.set(dir, setTimeout(() => { exportT.delete(dir); writeExports(dir).catch(() => {}); }, 2000)); }
const sessByDir = new Map(); // dir -> LiveSession（錄音中）
// 把譯文寫回：錄音中寫記憶體（session 自己存檔）；已結束則直接讀改寫 transcript.json
async function applyZh(dir, i, en, zh, ms) {
  const s = sessByDir.get(dir);
  if (s) {
    const l = s.lines[i];
    if (l && l.en === en) { l.zh = zh; delete l.needsTranslate; s.send({ type: "zh", i, text: zh, ms, provider: getConfig().provider }); }
    if (!s.closed) return s.saveSoon();
  }
  if (frozenDirs.has(dir)) return; // 精修中：之後會重新排入
  await withFile(dir, async () => {
    const f = path.join(dir, "transcript.json");
    const t = JSON.parse(await fsp.readFile(f, "utf8"));
    const l = t.lines?.[i];
    if (!l || l.en !== en) return;
    l.zh = zh; delete l.needsTranslate;
    await atomicWrite(f, JSON.stringify(t, null, 1));
  });
  exportsSoon(dir);
}
// 串流中的部分譯文：設定「講話時即時顯示中文」開啟時才推給錄音中的頁面，不存檔
function partialZh(dir, i, en, text) {
  const s = sessByDir.get(dir), l = s?.lines[i];
  if (l && l.en === en && !l.zh && getConfig().liveZh !== false) s.send({ type: "zh-partial", i, text });
}
function queueZh(dir, lines, l) {
  if (l.lang === "zh") return false; // 原文就是中文
  const ctx = lines.slice(Math.max(0, l.i - 2), l.i).map((x) => x?.en);
  return tr.enqueue({ key: `${path.relative(ROOT, dir)}#${l.i}`, en: l.en, ctx, onPartial: (t) => partialZh(dir, l.i, l.en, t), onDone: (zh, ms) => applyZh(dir, l.i, l.en, zh, ms) });
}
async function translateMissing(dir) {
  const t = JSON.parse(await fsp.readFile(path.join(dir, "transcript.json"), "utf8").catch(() => '{"lines":[]}'));
  let n = 0;
  for (const l of t.lines || []) if (l.en && (!l.zh || l.needsTranslate) && queueZh(dir, t.lines, l)) n++;
  return n;
}
const zhPending = (dir) => tr.pending(path.relative(ROOT, dir) + "#");

// 每 ~0.1 秒把「還沒確認的音訊」整段重轉一次：
//   - 連續兩輪結果的共同字首 → 確認（committed），之後不再變
//   - 其餘 → partial（灰字，隨時可能修正）
// 確認的字累積成句，遇到 . ? ! 就成為一行 final；音訊視窗隨之往前裁，保持在 ~10 秒內 → 每輪推理 ~0.2 秒
const MAX_WIN = +process.env.MAX_WIN || 10;
const MAX_BACKLOG = 60; // 秒
class LiveSession {
  constructor(ws, dir) {
    this.ws = ws; this.dir = dir;
    this.pcm = fs.createWriteStream(path.join(dir, "audio.pcm"), { flags: "a" });
    this.pcm.on("error", (e) => console.error(`[live] ${path.relative(ROOT, dir)} 音檔寫入失敗：`, e.message));
    this.samples = 0;
    this.buf = new Int16Array(RATE * 40); this.bufLen = 0; this.bufStart = 0; // 視窗（絕對樣本起點 bufStart）
    this.prev = [];       // 上一輪未確認的詞（絕對時間）
    this.cur = [];        // 已確認、但句子還沒結束的詞
    this.lastEnd = 0;     // 最後一個已確認詞的結束時間（絕對秒）
    this.inWin = [];      // 目前音訊窗口裡、已確認的詞
    this.lines = [];
    // 中斷後續錄：接著原本的逐字稿與音檔時間往下
    try { this.lines = JSON.parse(fs.readFileSync(path.join(dir, "transcript.json"), "utf8")).lines || []; } catch {}
    try { this.samples = this.bufStart = Math.floor(fs.statSync(path.join(dir, "audio.pcm")).size / 2); } catch {}
    this.lastEnd = this.bufStart / RATE;
    this.closed = false;
    // 講話時即時中文（暫定譯文）：翻譯目前已確認、但句子還沒結束的英文；只推給頁面、不存檔
    // 非同步執行，不會擋住 whisper 回圈；正式翻譯佇列有工作時先讓路
    this.liveZh = createLiveZh({
      minWords: 3, minGapMs: 700, maxWaitMs: 700,
      canRun: () => tr.busy === 0,
      translate: (en) => tr.translateOne(en, this.lines.slice(-2).map((x) => x.en)),
      onText: (zh, en) => { if (!this.closed && getConfig().liveZh !== false) this.send({ type: "zh-live", text: zh, en }); },
    });
    sessByDir.set(dir, this);
    for (const l of this.lines) if (!l.zh) queueZh(dir, this.lines, l); // 續錄：補翻之前沒翻到的
    this.loop();
  }
  push(int16) {
    if (this.closed) return; // 結束中 / 已結束：音檔串流已關閉，再寫會丟出 write after end
    this.pcm.write(Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength));
    this.samples += int16.length;
    if (this.bufLen + int16.length > this.buf.length) { const nb = new Int16Array((this.bufLen + int16.length) * 2); nb.set(this.buf.subarray(0, this.bufLen)); this.buf = nb; }
    this.buf.set(int16, this.bufLen); this.bufLen += int16.length;
    // whisper 還沒就緒 / 一直失敗時視窗不會被裁，100 分鐘會累積數百 MB：只保留最後 MAX_BACKLOG 秒
    if (this.bufLen > RATE * MAX_BACKLOG) { this.dropTo(this.t0 + this.bufLen / RATE - MAX_BACKLOG / 2); this.prev = []; this.inWin = []; }
  }
  send(m) { try { this.ws.send(JSON.stringify(m)); } catch {} }
  get t0() { return this.bufStart / RATE; }
  dropTo(abs) { // 丟掉 abs 秒之前的音訊
    const n = Math.min(this.bufLen, Math.max(0, Math.round((abs - this.t0) * RATE)));
    if (n <= 0) return;
    this.buf.copyWithin(0, n, this.bufLen); this.bufLen -= n; this.bufStart += n;
  }
  emitLine(ws) {
    if (!ws.length) return;
    let en = joinWords(ws.map((w) => w.text)).replace(/\b(\w+) \1\b/gi, "$1");
    en = en.charAt(0).toUpperCase() + en.slice(1);
    if (HALLU.test(en)) return;
    const line = { i: this.lines.length, start: ws[0].start, end: ws.at(-1).end, en, zh: "" };
    // 自動多語言：講中文的句子直接顯示（轉臺灣繁體），不用翻譯；en 欄位存原文
    if (isMostlyChinese(en)) { line.en = line.zh = toTaiwan(en); line.lang = "zh"; }
    this.lines.push(line);
    this.liveZh.reset();
    this.send({ type: "final", line });
    if (line.lang !== "zh") queueZh(this.dir, this.lines, line); // 立刻送去翻譯（不等待）
    this.save();
  }
  confirm(ws) {
    for (const w of ws) {
      this.cur.push(w); this.inWin.push(w); this.lastEnd = w.end;
      if (ENDS.test(w.text) || this.cur.length > 60) { this.emitLine(this.cur); this.cur = []; this.dropTo(w.end); this.inWin = []; }
    }
    if (getConfig().liveZh !== false && this.cur.length) {
      const en = this.partialText([]);
      if (isMostlyChinese(en)) this.liveZh.reset(); else this.liveZh.update(en); // 講中文時不需要暫定譯文
    }
  }
  partialText(rest) { const t = joinWords([...this.cur, ...rest].map((w) => w.text)); return isMostlyChinese(t) ? toTaiwan(t) : t; }
  async loop() {
    while (!this.closed) {
      const t0 = Date.now();
      await this.step().catch((e) => { this.send({ type: "error", message: String(e.message || e) }); });
      await new Promise((r) => setTimeout(r, Math.max(15, (+process.env.STEP_MS || 80) - (Date.now() - t0))));
    }
  }
  async step(final = false) {
    if (!whisperReady || this.bufLen < RATE * 0.3) return;
    if (!final && this.samples === this.seen) return; // 沒有新音訊就不重算
    this.seen = this.samples;
    const win = this.buf.slice(0, this.bufLen);
    const dur = win.length / RATE;
    if (rms(win) < 0.003) { // 整段幾乎靜音
      if (dur > 2) { this.dropTo(this.t0 + dur - 0.5); this.prev = []; this.inWin = []; this.send({ type: "partial", text: this.partialText([]) }); }
      return;
    }
    const base = this.t0, end = base + dur;
    const t = Date.now();
    let words = (await whisper(win)).map((w) => ({ text: w.text, start: base + w.start, end: base + w.end }));
    const ms = Date.now() - t;
    if (this.closed && !final) return;
    if (looped(words)) words = words.slice(0, Math.min(words.length, Math.ceil(dur * 3.5)));
    // 去掉窗口裡已確認的部分（inWin）：用詞對齊，對不上再退回用時間判斷
    const iw = this.inWin;
    if (iw.length) {
      const k1 = key(iw.at(-1)), k2 = iw.length > 1 ? key(iw.at(-2)) : null;
      let cut = -1;
      for (let j = Math.max(0, iw.length - 4); j < Math.min(words.length, iw.length + 3); j++) {
        if (key(words[j]) === k1 && (k2 === null || (j > 0 && key(words[j - 1]) === k2))) { cut = j + 1; break; }
      }
      words = cut >= 0 ? words.slice(cut) : words.filter((w) => w.start >= this.lastEnd - 0.1);
    }
    if (final) { this.confirm(words); this.emitLine(this.cur); this.cur = []; return; }
    // LocalAgreement-2：與上一輪的最長共同字首
    let k = 0;
    while (k < words.length && k < this.prev.length && key(words[k]) === key(this.prev[k])) k++;
    // 最後一個詞若離音訊尾端太近（可能被截斷），不確認
    while (k > 0 && words[k - 1].end > end - 0.25) k--;
    this.confirm(words.slice(0, k));
    const rest = words.slice(k);
    this.prev = rest;
    // 視窗太長（一直沒句點）：裁到最後確認處
    if (dur > MAX_WIN && this.lastEnd > base) { this.dropTo(Math.min(this.lastEnd, end - 3)); this.inWin = []; }
    else if (dur > MAX_WIN + 5) { this.dropTo(end - 5); this.prev = []; this.inWin = []; } // 連確認都沒有：硬裁
    if (DEBUG_STEP) console.log(`[step] t=${end.toFixed(1)} win=${dur.toFixed(1)}s ${ms}ms +${k} :: ${this.partialText(rest)}`);
    this.send({ type: "partial", text: this.partialText(rest), ms });
  }
  setStar(i, v) { if (frozenDirs.has(this.dir)) return; if (this.lines[i]) { this.lines[i].star = !!v; this.saveSoon(); } }
  saveSoon() { clearTimeout(this.st); this.st = setTimeout(() => this.save().then(() => this.done && writeExports(this.dir)).catch((e) => console.error(`[live] ${path.relative(ROOT, this.dir)} 存檔失敗：`, e.message)), 1000); }
  save() { const f = path.join(this.dir, "transcript.json"), data = JSON.stringify({ lines: this.lines }, null, 1); return withFile(this.dir, () => atomicWrite(f, data)); }
  async close() {
    if (this.closed) return; this.closed = true; this.liveZh.reset();
    try { await this.step(true); } catch {}
    this.emitLine(this.cur); this.cur = [];
    clearTimeout(this.st);
    await new Promise((r) => this.pcm.end(r));
    await this.save();
    await finalize(this.dir, this.samples / RATE);
    this.done = true;
    if (sessByDir.get(this.dir) === this) sessByDir.delete(this.dir); // 之後的譯文直接寫檔
    // 精修預設關閉（設定 autoRefine: true 才會在下課後自動排入）
    if (getConfig().autoRefine) queueRefine(this.dir, 8000);
  }
}
const DEBUG_STEP = !!process.env.DEBUG_STEP;

async function finalize(dir, seconds) {
  const meta = await readMeta(dir);
  meta.duration = Math.round(seconds); meta.status = "done"; meta.endedAt = new Date().toISOString();
  await writeMeta(dir, meta);
  await writeExports(dir);
  const pcm = path.join(dir, "audio.pcm");
  if (fs.existsSync(pcm) && fs.statSync(pcm).size > 0) {
    await new Promise((res) => execFile("ffmpeg", ["-y", "-loglevel", "error", "-f", "s16le", "-ar", String(RATE), "-ac", "1", "-i", pcm, "-c:a", "aac", "-b:a", "64k", path.join(dir, "audio.m4a")],
      (err) => { if (err) console.error("[ffmpeg]", err.message); else fs.rmSync(pcm, { force: true }); res(); }));
  }
}

const ts = (s) => { s = Math.floor(s); return [s / 3600, (s % 3600) / 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, "0")).join(":"); };
async function writeExports(dir) {
  const meta = await readMeta(dir);
  const { lines = [] } = JSON.parse(await fsp.readFile(path.join(dir, "transcript.json"), "utf8").catch(() => "{}"));
  const head = `# ${meta.title}\n\n課程：${meta.course}　日期：${new Date(meta.createdAt).toLocaleDateString("sv-SE")}　時長：${ts(meta.duration || 0)}\n\n`;
  await fsp.writeFile(path.join(dir, "transcript.md"), head + lines.map((l) => `[${ts(l.start)}]${l.star ? " ⭐" : ""} ${l.en}`).join("\n\n") + "\n");
  await fsp.writeFile(path.join(dir, "bilingual.md"), head + lines.map((l) => `[${ts(l.start)}]${l.star ? " ⭐" : ""} ${l.en}\n${l.zh || ""}`).join("\n\n") + "\n");
}

// ---------------- 精修佇列（下課後用 whisper-cli 整段重轉） ----------------
// 狀態持久化在 meta.status：queued → refining → done。伺服器重啟時會把 queued/refining 的重新排入。
const refineQ = [];
const frozenDirs = new Set();            // dir 列表
const refineProg = new Map();  // dir -> {pct, phase}
let refineBusy = false;
async function queueRefine(dir, delay = 0) {
  if (refineQ.includes(dir) || refineProg.has(dir)) return;
  if (!fs.existsSync(path.join(dir, "audio.m4a"))) return;
  try { const mt = await readMeta(dir); mt.status = "queued"; delete mt.refineError; await writeMeta(dir, mt); } catch { return; }
  refineProg.set(dir, { pct: 0, phase: "queued" });
  setTimeout(() => { refineQ.push(dir); runRefine(); }, delay);
}
async function runRefine() {
  if (refineBusy || !refineQ.length) return;
  // 有課正在錄音時先不跑（whisper-cli 會跟即時轉寫搶 GPU，拖慢字幕）
  if ([...live.values()].some((s) => !s.closed)) { clearTimeout(runRefine.t); runRefine.t = setTimeout(runRefine, 15000); return; }
  refineBusy = true;
  const dir = refineQ.shift();
  frozenDirs.add(dir); // 之後不再讓即時 session（結束後補翻）覆寫 transcript.json
  const t0 = Date.now();
  try {
    const r = await refineSession(dir, { onProgress: (pct, phase) => refineProg.set(dir, { pct, phase }) });
    await writeExports(dir);
    console.log(`[refine] ${path.relative(ROOT, dir)}：${r.lines.length} 句，${((Date.now() - t0) / 1000).toFixed(0)} 秒，需重翻 ${r.changed}`);
    frozenDirs.delete(dir);
    await translateMissing(dir);
  } catch (e) { console.error("[refine] 失敗", path.relative(ROOT, dir), e.message); }
  frozenDirs.delete(dir);
  refineProg.delete(dir);
  refineBusy = false;
  runRefine();
}
async function resumeRefines() {
  for (const course of await fsp.readdir(ROOT).catch(() => [])) {
    if (course.startsWith(".")) continue;
    for (const s of await fsp.readdir(path.join(ROOT, course)).catch(() => [])) {
      const d = path.join(ROOT, course, s);
      try { const mt = await readMeta(d); if (mt.status === "queued" || mt.status === "refining") queueRefine(d); } catch {}
    }
  }
}
const refineInfo = (d) => refineProg.get(d) || null;

// ---------------- 檔案 ----------------
const metaPath = (d) => path.join(d, "meta.json");
const readMeta = async (d) => JSON.parse(await fsp.readFile(metaPath(d), "utf8"));
const writeMeta = (d, m) => fsp.writeFile(metaPath(d), JSON.stringify(m, null, 1));
const safe = (s) => String(s || "").replace(/[\/\\:*?"<>|]/g, "-").trim().slice(0, 80) || "未命名";
const idOf = (d) => Buffer.from(path.relative(ROOT, d)).toString("base64url");
function dirOf(id) {
  const d = path.resolve(ROOT, Buffer.from(String(id), "base64url").toString());
  // 只接受「課程/課堂」或「.trash/課堂」兩層，不能指到課程資料夾本身或更外面
  const rel = path.relative(ROOT, d);
  if (!isInside(ROOT, d) || rel.split(path.sep).length !== 2) throw new Error("bad id");
  return d;
}

async function listSessions() {
  const out = [];
  for (const course of await fsp.readdir(ROOT).catch(() => [])) {
    const cd = path.join(ROOT, course);
    if (course.startsWith(".") || !(await fsp.stat(cd)).isDirectory()) continue;
    for (const s of await fsp.readdir(cd)) {
      const d = path.join(cd, s);
      try {
        const m = { id: idOf(d), ...(await readMeta(d)), refine: refineInfo(d) };
        if (m.status === "recording" && !live.has(m.id)) m.status = "interrupted";
        out.push(m);
      } catch {}
    }
  }
  return out.sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

// ---------------- HTTP ----------------
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".m4a": "audio/mp4", ".svg": "image/svg+xml" };
const json = (res, code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((r) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => { try { r(JSON.parse(s || "{}")); } catch { r({}); } }); });

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  try {
    if (u.pathname === "/api/status") return json(res, 200, { whisperReady, root: ROOT, translate: { ...publicConfig(), lastError: tr.lastError } });
    if (u.pathname === "/api/config") {
      if (req.method === "POST") { const c = saveConfig(await body(req)); syncLocal(); tr.kick(); return json(res, 200, publicConfig(c)); }
      return json(res, 200, publicConfig());
    }
    if (u.pathname === "/api/search") {
      const hits = await searchAll(ROOT, u.searchParams.get("q") || "", { limit: 100 });
      return json(res, 200, hits.map((h) => ({ ...h, id: idOf(path.join(ROOT, h.id)) })));
    }
    if (u.pathname === "/api/sessions" && req.method === "GET") return json(res, 200, await listSessions());
    if (u.pathname === "/api/trash" && req.method === "GET") {
      const td = path.join(ROOT, ".trash"), out = [];
      for (const n of await fsp.readdir(td).catch(() => [])) { try { out.push({ id: idOf(path.join(td, n)), ...(await readMeta(path.join(td, n))) }); } catch {} }
      return json(res, 200, out.sort((a, b) => (b.deletedAt || "").localeCompare(a.deletedAt || "")));
    }
    if (u.pathname === "/api/sessions" && req.method === "POST") {
      const b = await body(req);
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
      const d = path.join(ROOT, safe(b.course || "未分類"), safe(`${stamp} ${b.title || ""}`));
      await fsp.mkdir(d, { recursive: true });
      const meta = { title: b.title || stamp, course: b.course || "未分類", createdAt: now.toISOString(), status: "recording", duration: 0 };
      await writeMeta(d, meta);
      return json(res, 200, { id: idOf(d), ...meta });
    }
    const m = u.pathname.match(/^\/api\/sessions\/([\w-]+)(\/audio|\/restore|\/export|\/refine|\/translate)?$/);
    if (m) {
      const d = dirOf(m[1]);
      if (m[2] === "/restore") {
        const mt = await readMeta(d); delete mt.deletedAt; await writeMeta(d, mt);
        const cd = path.join(ROOT, safe(mt.course)); await fsp.mkdir(cd, { recursive: true });
        await fsp.rename(d, path.join(cd, path.basename(d).replace(/-\d{13}$/, "")));
        return json(res, 200, { ok: true });
      }
      if (m[2] === "/export") {
        const sp = u.searchParams, fmt = sp.get("format") || "txt";
        const opts = sp.has("lang") || sp.has("ts") || sp.has("starred")
          ? { lang: sp.get("lang") || "en", timestamps: sp.get("ts") !== "0", starredOnly: sp.get("starred") === "1" } : undefined;
        const lang = opts?.lang || (fmt.startsWith("bilingual") ? "both" : "en");
        // 要中文：先把還沒翻的句子翻好（有設定翻譯引擎時；最多等 60 秒），翻不了的標示「（未翻譯）」
        if (lang !== "en" && publicConfig().hasKey && !live.has(m[1])) {
          await translateMissing(d).catch(() => 0);
          for (let k = 0; k < 600 && zhPending(d); k++) await new Promise((r) => setTimeout(r, 100));
          await withFile(d, async () => {});
        }
        const e = await exportSession(d, fmt, opts);
        const ascii = e.filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
        res.writeHead(200, { "content-type": e.mime, "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(e.filename)}` });
        return res.end(e.data);
      }
      if (m[2] === "/translate") {
        if (req.method !== "POST") return json(res, 405, {});
        const queued = await translateMissing(d);
        return json(res, 200, { queued, pending: zhPending(d), ...publicConfig() });
      }
      if (m[2] === "/refine") {
        if (req.method !== "POST") return json(res, 405, {});
        if (live.has(m[1])) return json(res, 409, { error: "錄音中，無法精修" });
        if (!fs.existsSync(path.join(d, "audio.m4a"))) return json(res, 400, { error: "沒有音檔" });
        await queueRefine(d);
        return json(res, 200, { ok: true });
      }
      if (m[2]) {
        const f = path.join(d, "audio.m4a");
        const st = await fsp.stat(f);
        const range = parseByteRange(req.headers.range, st.size);
        if (range?.invalid) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
        if (range) {
          const { start, end } = range;
          res.writeHead(206, { "content-type": "audio/mp4", "content-range": `bytes ${start}-${end}/${st.size}`, "accept-ranges": "bytes", "content-length": end - start + 1 });
          return fs.createReadStream(f, { start, end }).pipe(res);
        }
        res.writeHead(200, { "content-type": "audio/mp4", "content-length": st.size, "accept-ranges": "bytes" });
        return fs.createReadStream(f).pipe(res);
      }
      if (req.method === "GET") {
        const tr = JSON.parse(await fsp.readFile(path.join(d, "transcript.json"), "utf8").catch(() => '{"lines":[]}'));
        const notes = await fsp.readFile(path.join(d, "notes.md"), "utf8").catch(() => "");
        return json(res, 200, { id: m[1], ...(await readMeta(d)), lines: tr.lines, refined: tr.refined || null, refine: refineInfo(d), zhPending: zhPending(d), notes, hasAudio: fs.existsSync(path.join(d, "audio.m4a")), dir: d });
      }
      if (req.method === "PATCH") {
        const b = await body(req);
        if (b.lines) {
          if (refineProg.get(d)?.phase && refineProg.get(d).phase !== "queued") return json(res, 409, { error: "精修中，請稍後" });
          // 保留 transcript.json 其他欄位（如 refined）；寫入用 tmp+rename 避免半個檔案
          // 譯文由伺服器在背景寫入：瀏覽器送來的舊資料若 zh 是空的，保留檔案裡已有的譯文
          const f = path.join(d, "transcript.json");
          await withFile(d, async () => {
            const old = JSON.parse(await fsp.readFile(f, "utf8").catch(() => "{}"));
            const lines = b.lines.map((l) => { const o = old.lines?.[l.i]; return o && o.en === l.en && o.zh && !l.zh ? { ...l, zh: o.zh, needsTranslate: undefined } : l; });
            await atomicWrite(f, JSON.stringify({ ...old, lines }, null, 1));
          });
          await writeExports(d);
        }
        if (b.title) { const mt = await readMeta(d); mt.title = b.title; await writeMeta(d, mt); await writeExports(d); }
        return json(res, 200, { ok: true });
      }
      if (req.method === "DELETE") {
        const trash = path.join(ROOT, ".trash"); await fsp.mkdir(trash, { recursive: true });
        if (d.startsWith(trash + path.sep)) { await fsp.rm(d, { recursive: true, force: true }); return json(res, 200, { ok: true }); } // 垃圾桶裡再刪 = 永久刪除
        const s = live.get(m[1]);
        if (s) await closeLive(m[1], s).catch((e) => console.error(`[live] ${m[1]} 刪除前結束失敗：`, e.message));
        { const mt = await readMeta(d); mt.deletedAt = new Date().toISOString(); await writeMeta(d, mt); }
        await fsp.rename(d, path.join(trash, path.basename(d) + "-" + Date.now()));
        return json(res, 200, { ok: true });
      }
    }
    // 靜態檔案
    const pub = path.join(DIR, "public");
    let f = path.join(pub, u.pathname === "/" ? "index.html" : decodeURIComponent(u.pathname));
    if (!isInside(pub, f)) return json(res, 403, {});
    if (!path.extname(f)) f += ".html";
    const data = await fsp.readFile(f);
    res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
    res.end(data);
  } catch (e) {
    json(res, e.code === "ENOENT" ? 404 : 500, { error: String(e.message || e) });
  }
});

const wss = new WebSocketServer({ server, path: "/live" });
const live = new Map(); // id -> LiveSession（斷線重連時沿用）
const opening = new Map(); // id -> Promise<LiveSession>（同一堂課同時兩個連線時，只建立一個 session）
async function openLiveSession(id, d, ws) {
  const s = live.get(id);
  if (s?.closed) return null; // 正在收尾：不要再開一個新的 session 搶同一個資料夾
  if (s) { clearTimeout(s.orphan); s.ws = ws; s.send({ type: "resume", lines: s.lines, sec: s.samples / RATE }); return s; }
  const mt = await readMeta(d).catch(() => null);
  if (!mt || mt.status !== "recording") return null;
  const created = new LiveSession(ws, d); live.set(id, created);
  if (created.samples) created.send({ type: "resume", lines: created.lines, sec: created.samples / RATE });
  return created;
}
async function closeLive(id, s) {
  try { await s.close(); } finally { if (live.get(id) === s) live.delete(id); }
}
wss.on("connection", async (ws, req) => {
  const id = new URL(req.url, "http://x").searchParams.get("id");
  let d; try { d = dirOf(id); } catch { return ws.close(); }
  // 先掛上監聽，等 session 建好前收到的音訊先暫存，不要丟掉
  const early = [];
  let s = null;
  const onMessage = async (data, isBinary) => {
    if (!s) return void early.push([data, isBinary]);
    if (isBinary) return s.push(new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.type === "star") s.setStar(m.i, m.value);
    else if (m.type === "stop") {
      try { await closeLive(id, s); s.send({ type: "stopped" }); }
      catch (e) { console.error(`[live] ${id} 結束失敗：`, e.message); s.send({ type: "error", message: "結束時發生錯誤：" + e.message }); }
    }
    else if (m.type === "ping") s.send({ type: "pong" });
  };
  ws.on("message", (data, isBinary) => { onMessage(data, isBinary).catch((e) => console.error(`[live] ${id}`, e)); });
  // 斷線 90 秒沒重連：自動結束、存檔
  const armOrphan = () => { if (s && s.ws === ws && !s.closed) s.orphan = setTimeout(() => closeLive(id, s).catch((e) => console.error(`[live] ${id} 自動結束失敗：`, e.message)), 90000); };
  ws.on("close", armOrphan);
  const p = opening.get(id) || openLiveSession(id, d, ws).finally(() => opening.delete(id));
  opening.set(id, p);
  try { s = await p; } catch (e) { console.error(`[live] ${id} 開啟失敗：`, e.message); }
  if (!s) { try { ws.send(JSON.stringify({ type: "error", message: "這堂課已經結束" })); } catch {} return ws.close(); }
  if (s.ws !== ws) { clearTimeout(s.orphan); s.ws = ws; s.send({ type: "resume", lines: s.lines, sec: s.samples / RATE }); }
  for (const [data, isBinary] of early.splice(0)) ws.emit("message", data, isBinary);
  if (ws.readyState !== ws.OPEN) armOrphan(); // 等待期間就斷線了：照樣倒數自動結束
});

server.listen(PORT, "127.0.0.1", () => { console.log(`課堂逐字稿：http://localhost:${PORT}   （檔案：${ROOT}）`); resumeRefines(); syncLocal(); });
