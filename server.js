// 课堂逐字稿：本地服务器
// - 托管网页（public/）
// - 启动 whisper.cpp 的 whisper-server（模型常驻 GPU）
// - WebSocket /live：接收浏览器 16kHz PCM，边听边转（LocalAgreement），回传 partial / final
// - 档案存于 ~/Lectures/<课程>/<日期 名称>/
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
  // 就绪判定：轮询 /health（模型载入完成后回 {"status":"ok"}）
  const poll = setInterval(async () => {
    try { const r = await fetch(`http://127.0.0.1:${WPORT}/health`); if (r.ok) { whisperReady = true; clearInterval(poll); console.log("[whisper] 模型已就绪"); warmup(); } } catch {}
  }, 500);
  p.on("exit", (c) => { clearInterval(poll); whisperReady = false; if (shuttingDown) return; console.error(`[whisper] 结束 (${c})，3 秒后重启`); setTimeout(startWhisper, 3000); });
}
let whisperProc, shuttingDown = false;
const shutdown = () => { shuttingDown = true; try { whisperProc?.kill(); } catch {} process.exit(0); };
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
  fd.append("language", "en");
  if (prompt) fd.append("prompt", prompt);
  // 关键加速：encoder 只算实际音长，不补满 30 秒（1500 = 30 秒）。
  // 太小会让 Whisper 幻觉、无限重复，实测下限 512（约 10 秒）才稳。
  fd.append("audio_ctx", String(Math.min(1500, Math.ceil(Math.max(512, (int16.length / RATE) * 50 + 200) / 64) * 64)));
  const r = await fetch(`http://127.0.0.1:${WPORT}/inference`, { method: "POST", body: fd });
  if (!r.ok) throw new Error(`whisper ${r.status}`);
  const j = await r.json();
  // 拆成「词」：whisper.cpp 的 words 是 token，开头没空格的要并到前一个词
  const words = [];
  for (const s of j.segments || []) {
    if (s.no_speech_prob > 0.8 && HALLU.test(String(s.text).trim())) continue;
    for (const w of s.words || []) {
      const t = String(w.word ?? "");
      if (!t.trim() || /^\s*\[/.test(t)) continue;
      if (words.length && !/^\s/.test(t)) { const p = words.at(-1); p.text += t; p.end = +w.end; }
      else words.push({ text: t.trim(), start: +w.start, end: +w.end });
    }
  }
  return words;
}

// Whisper 在静音上常见的幻觉句
const HALLU = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|bye\.?|hmm+\.?|um+\.?|uh+\.?|\.+|♪+)$/i;
const rms = (a, from = 0) => { let s = 0, n = 0; for (let i = Math.max(0, from); i < a.length; i++) { s += a[i] * a[i]; n++; } return n ? Math.sqrt(s / n) / 32768 : 0; };
const key = (w) => w.text.toLowerCase().replace(/[^a-z0-9]/g, "");
const ENDS = /[.?!]["')]?$/;
// 同一段话重复 3 次以上 → 视为幻觉
const looped = (ws) => { const t = ws.map(key).join(" "); return /(\b.{6,}?\b)( \1){2,}/.test(t); };

// ---------------- 边听边转（字级 LocalAgreement-2） ----------------
// 每 ~0.1 秒把「还没确认的音频」整段重转一次：
//   - 连续两轮结果的共同前缀 → 确认（committed），之后不再变
//   - 其余 → partial（灰字，随时可能修正）
// 确认的字累积成句，遇到 . ? ! 就成为一行 final；音频窗口随之往前裁，保持在 ~10 秒内 → 每轮推理 ~0.2 秒
const MAX_WIN = +process.env.MAX_WIN || 10;
class LiveSession {
  constructor(ws, dir) {
    this.ws = ws; this.dir = dir;
    this.pcm = fs.createWriteStream(path.join(dir, "audio.pcm"), { flags: "a" });
    this.samples = 0;
    this.buf = new Int16Array(RATE * 40); this.bufLen = 0; this.bufStart = 0; // 窗口（绝对样本起点 bufStart）
    this.prev = [];       // 上一轮未确认的词（绝对时间）
    this.cur = [];        // 已确认、但句子还没结束的词
    this.lastEnd = 0;     // 最后一个已确认词的结束时间（绝对秒）
    this.inWin = [];      // 目前音频窗口里、已确认的词
    this.lines = [];
    // 中断后续录：接着原本的逐字稿与音档时间往下
    try { this.lines = JSON.parse(fs.readFileSync(path.join(dir, "transcript.json"), "utf8")).lines || []; } catch {}
    try { this.samples = this.bufStart = Math.floor(fs.statSync(path.join(dir, "audio.pcm")).size / 2); } catch {}
    this.lastEnd = this.bufStart / RATE;
    this.closed = false;
    this.loop();
  }
  push(int16) {
    this.pcm.write(Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength));
    this.samples += int16.length;
    if (this.bufLen + int16.length > this.buf.length) { const nb = new Int16Array((this.bufLen + int16.length) * 2); nb.set(this.buf.subarray(0, this.bufLen)); this.buf = nb; }
    this.buf.set(int16, this.bufLen); this.bufLen += int16.length;
  }
  send(m) { try { this.ws.send(JSON.stringify(m)); } catch {} }
  get t0() { return this.bufStart / RATE; }
  dropTo(abs) { // 丢掉 abs 秒之前的音频
    const n = Math.min(this.bufLen, Math.max(0, Math.round((abs - this.t0) * RATE)));
    if (n <= 0) return;
    this.buf.copyWithin(0, n, this.bufLen); this.bufLen -= n; this.bufStart += n;
  }
  emitLine(ws) {
    if (!ws.length) return;
    let en = ws.map((w) => w.text).join(" ").replace(/\s+([,.?!;:%])/g, "$1").replace(/\b(\w+) \1\b/gi, "$1");
    en = en.charAt(0).toUpperCase() + en.slice(1);
    if (HALLU.test(en)) return;
    const line = { i: this.lines.length, start: ws[0].start, end: ws.at(-1).end, en, zh: "" };
    this.lines.push(line);
    this.send({ type: "final", line });
    this.save();
  }
  confirm(ws) {
    for (const w of ws) {
      this.cur.push(w); this.inWin.push(w); this.lastEnd = w.end;
      if (ENDS.test(w.text) || this.cur.length > 60) { this.emitLine(this.cur); this.cur = []; this.dropTo(w.end); this.inWin = []; }
    }
  }
  partialText(rest) { return [...this.cur, ...rest].map((w) => w.text).join(" ").replace(/\s+([,.?!;:%])/g, "$1"); }
  async loop() {
    while (!this.closed) {
      const t0 = Date.now();
      await this.step().catch((e) => { this.send({ type: "error", message: String(e.message || e) }); });
      await new Promise((r) => setTimeout(r, Math.max(15, (+process.env.STEP_MS || 80) - (Date.now() - t0))));
    }
  }
  async step(final = false) {
    if (!whisperReady || this.bufLen < RATE * 0.3) return;
    if (!final && this.samples === this.seen) return; // 没有新音频就不重算
    this.seen = this.samples;
    const win = this.buf.slice(0, this.bufLen);
    const dur = win.length / RATE;
    if (rms(win) < 0.003) { // 整段几乎静音
      if (dur > 2) { this.dropTo(this.t0 + dur - 0.5); this.prev = []; this.inWin = []; this.send({ type: "partial", text: this.partialText([]) }); }
      return;
    }
    const base = this.t0, end = base + dur;
    const t = Date.now();
    let words = (await whisper(win)).map((w) => ({ text: w.text, start: base + w.start, end: base + w.end }));
    const ms = Date.now() - t;
    if (this.closed && !final) return;
    if (looped(words)) words = words.slice(0, Math.min(words.length, Math.ceil(dur * 3.5)));
    // 去掉窗口里已确认的部分（inWin）：用词对齐，对不上再退回用时间判断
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
    // LocalAgreement-2：与上一轮的最长共同前缀
    let k = 0;
    while (k < words.length && k < this.prev.length && key(words[k]) === key(this.prev[k])) k++;
    // 最后一个词若离音频尾端太近（可能被截断），不确认
    while (k > 0 && words[k - 1].end > end - 0.25) k--;
    this.confirm(words.slice(0, k));
    const rest = words.slice(k);
    this.prev = rest;
    // 窗口太长（一直没句点）：裁到最后确认处
    if (dur > MAX_WIN && this.lastEnd > base) { this.dropTo(Math.min(this.lastEnd, end - 3)); this.inWin = []; }
    else if (dur > MAX_WIN + 5) { this.dropTo(end - 5); this.prev = []; this.inWin = []; } // 连确认都没有：硬裁
    if (DEBUG_STEP) console.log(`[step] t=${end.toFixed(1)} win=${dur.toFixed(1)}s ${ms}ms +${k} :: ${this.partialText(rest)}`);
    this.send({ type: "partial", text: this.partialText(rest), ms });
  }
  setZh(i, zh) { if (frozenDirs.has(this.dir)) return; if (this.lines[i]) { this.lines[i].zh = zh; this.saveSoon(); } }
  setStar(i, v) { if (frozenDirs.has(this.dir)) return; if (this.lines[i]) { this.lines[i].star = !!v; this.saveSoon(); } }
  saveSoon() { clearTimeout(this.st); this.st = setTimeout(() => this.save().then(() => this.done && writeExports(this.dir)), 1000); }
  save() { return fsp.writeFile(path.join(this.dir, "transcript.json"), JSON.stringify({ lines: this.lines }, null, 1)); }
  async close() {
    if (this.closed) return; this.closed = true;
    try { await this.step(true); } catch {}
    this.emitLine(this.cur); this.cur = [];
    clearTimeout(this.st);
    await new Promise((r) => this.pcm.end(r));
    await this.save();
    await finalize(this.dir, this.samples / RATE);
    this.done = true; // 之后仍可收 zh（结束后补翻的最后几句）
    // 精修：等几秒让浏览器补翻的最后几句存进来，再排入队列
    queueRefine(this.dir, 8000);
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
      (err) => { if (!err) fs.unlinkSync(pcm); else console.error("[ffmpeg]", err.message); res(); }));
  }
}

const ts = (s) => { s = Math.floor(s); return [s / 3600, (s % 3600) / 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, "0")).join(":"); };
async function writeExports(dir) {
  const meta = await readMeta(dir);
  const { lines = [] } = JSON.parse(await fsp.readFile(path.join(dir, "transcript.json"), "utf8").catch(() => "{}"));
  const head = `# ${meta.title}\n\n课程：${meta.course}　日期：${new Date(meta.createdAt).toLocaleDateString("sv-SE")}　时长：${ts(meta.duration || 0)}\n\n`;
  await fsp.writeFile(path.join(dir, "transcript.md"), head + lines.map((l) => `[${ts(l.start)}]${l.star ? " ⭐" : ""} ${l.en}`).join("\n\n") + "\n");
  await fsp.writeFile(path.join(dir, "bilingual.md"), head + lines.map((l) => `[${ts(l.start)}]${l.star ? " ⭐" : ""} ${l.en}\n${l.zh || ""}`).join("\n\n") + "\n");
}

// ---------------- 精修队列（下课后用 whisper-cli 整段重转） ----------------
// 状态持久化在 meta.status：queued → refining → done。服务器重启时会把 queued/refining 的重新排入。
const refineQ = [];
const frozenDirs = new Set();            // dir 列表
const refineProg = new Map();  // dir -> {pct, phase}
let refineBusy = false;
async function queueRefine(dir, delay = 0) {
  if (process.env.NO_REFINE) return;
  if (refineQ.includes(dir) || refineProg.has(dir)) return;
  if (!fs.existsSync(path.join(dir, "audio.m4a"))) return;
  try { const mt = await readMeta(dir); mt.status = "queued"; delete mt.refineError; await writeMeta(dir, mt); } catch { return; }
  refineProg.set(dir, { pct: 0, phase: "queued" });
  setTimeout(() => { refineQ.push(dir); runRefine(); }, delay);
}
async function runRefine() {
  if (refineBusy || !refineQ.length) return;
  // 有课正在录音时先不跑（whisper-cli 会跟即时转写抢 GPU，拖慢字幕）
  if ([...live.values()].some((s) => !s.closed)) { clearTimeout(runRefine.t); runRefine.t = setTimeout(runRefine, 15000); return; }
  refineBusy = true;
  const dir = refineQ.shift();
  frozenDirs.add(dir); // 之后不再让即时 session（结束后补翻）覆写 transcript.json
  const t0 = Date.now();
  try {
    const r = await refineSession(dir, { onProgress: (pct, phase) => refineProg.set(dir, { pct, phase }) });
    await writeExports(dir);
    console.log(`[refine] ${path.relative(ROOT, dir)}：${r.lines.length} 句，${((Date.now() - t0) / 1000).toFixed(0)} 秒，需重翻 ${r.changed}`);
  } catch (e) { console.error("[refine] 失败", path.relative(ROOT, dir), e.message); }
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

// ---------------- 档案 ----------------
const metaPath = (d) => path.join(d, "meta.json");
const readMeta = async (d) => JSON.parse(await fsp.readFile(metaPath(d), "utf8"));
const writeMeta = (d, m) => fsp.writeFile(metaPath(d), JSON.stringify(m, null, 1));
const safe = (s) => String(s || "").replace(/[\/\\:*?"<>|]/g, "-").trim().slice(0, 80) || "未命名";
const idOf = (d) => Buffer.from(path.relative(ROOT, d)).toString("base64url");
function dirOf(id) {
  const d = path.resolve(ROOT, Buffer.from(String(id), "base64url").toString());
  if (!d.startsWith(ROOT + path.sep)) throw new Error("bad id");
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
    if (u.pathname === "/api/status") return json(res, 200, { whisperReady, root: ROOT });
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
      const d = path.join(ROOT, safe(b.course || "未分类"), safe(`${stamp} ${b.title || ""}`));
      await fsp.mkdir(d, { recursive: true });
      const meta = { title: b.title || stamp, course: b.course || "未分类", createdAt: now.toISOString(), status: "recording", duration: 0 };
      await writeMeta(d, meta);
      return json(res, 200, { id: idOf(d), ...meta });
    }
    const m = u.pathname.match(/^\/api\/sessions\/([\w-]+)(\/audio|\/restore|\/export|\/refine)?$/);
    if (m) {
      const d = dirOf(m[1]);
      if (m[2] === "/restore") {
        const mt = await readMeta(d); delete mt.deletedAt; await writeMeta(d, mt);
        const cd = path.join(ROOT, safe(mt.course)); await fsp.mkdir(cd, { recursive: true });
        await fsp.rename(d, path.join(cd, path.basename(d).replace(/-\d{13}$/, "")));
        return json(res, 200, { ok: true });
      }
      if (m[2] === "/export") {
        const e = await exportSession(d, u.searchParams.get("format") || "txt");
        const ascii = e.filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
        res.writeHead(200, { "content-type": e.mime, "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(e.filename)}` });
        return res.end(e.data);
      }
      if (m[2] === "/refine") {
        if (req.method !== "POST") return json(res, 405, {});
        if (live.has(m[1])) return json(res, 409, { error: "录音中，无法精修" });
        if (!fs.existsSync(path.join(d, "audio.m4a"))) return json(res, 400, { error: "没有音档" });
        await queueRefine(d);
        return json(res, 200, { ok: true });
      }
      if (m[2]) {
        const f = path.join(d, "audio.m4a");
        const st = await fsp.stat(f);
        const range = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
        if (range) {
          const a = +range[1], z = range[2] ? +range[2] : st.size - 1;
          res.writeHead(206, { "content-type": "audio/mp4", "content-range": `bytes ${a}-${z}/${st.size}`, "accept-ranges": "bytes", "content-length": z - a + 1 });
          return fs.createReadStream(f, { start: a, end: z }).pipe(res);
        }
        res.writeHead(200, { "content-type": "audio/mp4", "content-length": st.size, "accept-ranges": "bytes" });
        return fs.createReadStream(f).pipe(res);
      }
      if (req.method === "GET") {
        const tr = JSON.parse(await fsp.readFile(path.join(d, "transcript.json"), "utf8").catch(() => '{"lines":[]}'));
        const notes = await fsp.readFile(path.join(d, "notes.md"), "utf8").catch(() => "");
        return json(res, 200, { id: m[1], ...(await readMeta(d)), lines: tr.lines, refined: tr.refined || null, refine: refineInfo(d), notes, hasAudio: fs.existsSync(path.join(d, "audio.m4a")), dir: d });
      }
      if (req.method === "PATCH") {
        const b = await body(req);
        if (b.lines) {
          if (refineProg.get(d)?.phase && refineProg.get(d).phase !== "queued") return json(res, 409, { error: "精修中，请稍后" });
          // 保留 transcript.json 其他栏位（如 refined）；写入用 tmp+rename 避免半个档案
          const f = path.join(d, "transcript.json");
          const old = JSON.parse(await fsp.readFile(f, "utf8").catch(() => "{}"));
          await fsp.writeFile(f + ".tmp", JSON.stringify({ ...old, lines: b.lines }, null, 1)); await fsp.rename(f + ".tmp", f);
          await writeExports(d);
        }
        if (b.title) { const mt = await readMeta(d); mt.title = b.title; await writeMeta(d, mt); await writeExports(d); }
        return json(res, 200, { ok: true });
      }
      if (req.method === "DELETE") {
        const trash = path.join(ROOT, ".trash"); await fsp.mkdir(trash, { recursive: true });
        if (d.startsWith(trash + path.sep)) { await fsp.rm(d, { recursive: true, force: true }); return json(res, 200, { ok: true }); } // 垃圾桶里再删 = 永久删除
        live.get(m[1])?.close().catch(() => {}); live.delete(m[1]);
        { const mt = await readMeta(d); mt.deletedAt = new Date().toISOString(); await writeMeta(d, mt); }
        await fsp.rename(d, path.join(trash, path.basename(d) + "-" + Date.now()));
        return json(res, 200, { ok: true });
      }
    }
    // 静态档案
    let f = path.join(DIR, "public", u.pathname === "/" ? "index.html" : u.pathname);
    if (!f.startsWith(path.join(DIR, "public"))) return json(res, 403, {});
    if (!path.extname(f)) f += ".html";
    const data = await fsp.readFile(f);
    res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" });
    res.end(data);
  } catch (e) {
    json(res, e.code === "ENOENT" ? 404 : 500, { error: String(e.message || e) });
  }
});

const wss = new WebSocketServer({ server, path: "/live" });
const live = new Map(); // id -> LiveSession（断线重连时沿用）
wss.on("connection", async (ws, req) => {
  const id = new URL(req.url, "http://x").searchParams.get("id");
  let d; try { d = dirOf(id); } catch { return ws.close(); }
  let s = live.get(id);
  if (s && !s.closed) { clearTimeout(s.orphan); s.ws = ws; s.send({ type: "resume", lines: s.lines, sec: s.samples / RATE }); }
  else {
    const mt = await readMeta(d).catch(() => null);
    if (!mt || mt.status !== "recording") { ws.send(JSON.stringify({ type: "error", message: "这堂课已经结束" })); return ws.close(); }
    s = new LiveSession(ws, d); live.set(id, s);
    if (s.samples) s.send({ type: "resume", lines: s.lines, sec: s.samples / RATE });
  }
  // 断线 90 秒没重连：自动结束、存档
  ws.on("close", () => { if (s.ws === ws && !s.closed) s.orphan = setTimeout(() => { s.close().catch(() => {}); live.delete(id); }, 90000); });
  ws.on("message", async (data, isBinary) => {
    if (isBinary) return s.push(new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.type === "zh") s.setZh(m.i, String(m.text || ""));
    else if (m.type === "star") s.setStar(m.i, m.value);
    else if (m.type === "stop") { await s.close(); live.delete(id); s.send({ type: "stopped" }); }
    else if (m.type === "ping") s.send({ type: "pong" });
  });
});

server.listen(PORT, "127.0.0.1", () => { console.log(`课堂逐字稿：http://localhost:${PORT}   （档案：${ROOT}）`); resumeRefines(); });
