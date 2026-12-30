// Post-class refinement: re-transcribe audio.m4a with whisper-cli (+VAD) and merge stars/zh.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { createWriteStream, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MODELS_DIR = process.env.MODELS_DIR || path.join(ROOT, 'models');
const HF = 'https://huggingface.co';
const MODEL_URLS = {
  'large-v3-turbo': `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin`,
  'large-v3': `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin`,
};
const VAD_FILE = 'ggml-silero-v5.1.2.bin';
const VAD_URL = `${HF}/ggml-org/whisper-vad/resolve/main/${VAD_FILE}`;

async function download(url, dest) {
  if (existsSync(dest)) return dest;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${url}: ${res.status}`);
  const tmp = dest + '.part';
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
  await fs.rename(tmp, dest);
  return dest;
}

export async function ensureModel(name = 'large-v3-turbo') {
  if (!MODEL_URLS[name]) throw new Error('unknown model ' + name);
  return download(MODEL_URLS[name], path.join(MODELS_DIR, `ggml-${name}.bin`));
}
export const ensureVad = () => download(VAD_URL, path.join(MODELS_DIR, VAD_FILE));

/** 精修中的子行程（whisper-cli / ffmpeg）；伺服器結束時要一併關掉，否則會變成孤兒繼續吃 GPU */
const running = new Set();
export function killRunningChildren() {
  for (const p of running) { try { p.kill(); } catch (e) { console.error('[refine] 關閉子行程失敗：', e.message); } }
}

function run(cmd, args, onStderr) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    running.add(p);
    p.on('close', () => running.delete(p));
    let err = '';
    p.stdout.on('data', () => {});
    p.stderr.on('data', d => { const s = d.toString(); err = (err + s).slice(-4000); onStderr?.(s); });
    p.on('error', reject);
    p.on('close', c => c === 0 ? resolve() : reject(new Error(`${cmd} exit ${c}: ${err}`)));
  });
}

async function writeAtomic(file, obj) {
  const tmp = file + '.tmp' + process.pid;
  await fs.writeFile(tmp, JSON.stringify(obj, null, 2));
  await fs.rename(tmp, file);
}
async function readJSON(file, dflt) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); } catch { return dflt; }
}
async function setStatus(dir, status, extra = {}) {
  const f = path.join(dir, 'meta.json');
  const meta = await readJSON(f, {});
  Object.assign(meta, { status }, extra);
  await writeAtomic(f, meta);
}

// whisper JSON (-ojf) -> word-ish tokens with times -> sentence lines
// whisper.cpp 1.8 with --vad maps only *segment* boundaries back to the original timeline; token
// offsets inside a segment are in "speech-only" time (silences removed). Re-expand them using the
// speech regions from ffmpeg silencedetect.
async function speechRegions(wav) {
  let log = '';
  await run('ffmpeg', ['-hide_banner', '-nostats', '-i', wav, '-af', 'silencedetect=n=-35dB:d=0.6', '-f', 'null', '-'], s => { log += s; });
  const sil = [];
  let st = null;
  for (const m of log.matchAll(/silence_(start|end): ([\d.]+)/g)) {
    if (m[1] === 'start') st = +m[2]; else if (st != null) { sil.push([st, +m[2]]); st = null; }
  }
  if (st != null) sil.push([st, Infinity]);
  return sil;
}
function remapSegment(toks, from, to, silences) {
  if (!toks.length) return;
  // speech intervals inside the segment's original range [from,to]
  const regs = []; let cur = from;
  for (const [a, b] of silences) {
    if (b <= from || a >= to) continue;
    if (a > cur) regs.push([cur, Math.min(a, to)]);
    cur = Math.max(cur, b);
  }
  if (cur < to) regs.push([cur, to]);
  const c0 = Math.min(...toks.map(t => t.start)), c1 = Math.max(...toks.map(t => t.end));
  const S = regs.reduce((n, [a, b]) => n + b - a, 0), C = c1 - c0;
  if (!regs.length || C <= 0) return;
  const k = S / C;
  const map = x => {
    let r = (x - c0) * k;
    for (let n = 0; n < regs.length; n++) { const [a, b] = regs[n]; if (r <= b - a) return [a + r, n]; r -= b - a; }
    return [to, regs.length - 1];
  };
  let prev = '';
  for (const t of toks) {
    let [st, n] = map(t.start); const [en] = map(t.end);
    // sentence-initial word landing just before a pause belongs after it
    if (/[.?!]\s*$/.test(prev) && n + 1 < regs.length && regs[n][1] - st < 0.6) st = regs[n + 1][0];
    t.start = st; t.end = Math.max(st, en); prev = t.text;
  }
}

function tokensFromWhisper(j, silences = []) {
  const toks = [];
  for (const seg of j.transcription || []) {
    const first = toks.length;
    const pieces = (seg.tokens || []).filter(t => !/^\[_|^\[/.test(t.text) && t.text !== '');
    if (!pieces.length) {
      toks.push({ text: ' ' + seg.text.trim(), start: seg.offsets.from / 1000, end: seg.offsets.to / 1000 });
      continue;
    }
    for (const t of pieces) toks.push({ text: t.text, start: t.offsets.from / 1000, end: t.offsets.to / 1000 });
    if (silences.length) remapSegment(toks.slice(first), seg.offsets.from / 1000, seg.offsets.to / 1000, silences);
  }
  return toks;
}

export function splitSentences(toks, maxLen = 220) {
  const lines = [];
  let cur = null;
  const flush = () => {
    if (cur && cur.en.trim()) lines.push({ start: +cur.start.toFixed(2), end: +cur.end.toFixed(2), en: cur.en.trim().replace(/\s+/g, ' ') });
    cur = null;
  };
  for (const t of toks) {
    // long silence gap also ends a sentence
    if (cur && t.start - cur.end > 1.5 && /\S/.test(cur.en)) flush();
    if (!cur) cur = { start: t.start, end: t.end, en: '' };
    cur.en += t.text; cur.end = Math.max(cur.end, t.end);
    const s = cur.en.trimEnd();
    const isEnd = /[.?!]["')\]]?$/.test(s) && !/\b(?:Mr|Mrs|Dr|Prof|e\.g|i\.e|vs|etc)\.$/i.test(s);
    if (isEnd || (s.length > maxLen && /[,;:]$/.test(s))) flush();
  }
  flush();
  return lines.map((l, i) => ({ i, ...l }));
}

const norm = s => (s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
function similar(a, b) {
  const A = new Set(norm(a).split(' ')), B = new Set(norm(b).split(' '));
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
}

// Map old lines onto new lines by time overlap. star: any overlapping starred old line.
// zh: kept only if the best-overlapping old line's en is nearly identical; else cleared + needsTranslate.
export function mergeOld(newLines, oldLines = []) {
  let k = 0;
  return newLines.map(nl => {
    const overl = [];
    while (k < oldLines.length && oldLines[k].end <= nl.start) k++;
    for (let j = Math.max(0, k - 2); j < oldLines.length && oldLines[j].start < nl.end; j++) {
      const o = oldLines[j];
      const ov = Math.min(o.end, nl.end) - Math.max(o.start, nl.start);
      if (ov > 0) overl.push({ o, ov });
    }
    const out = { ...nl };
    if (overl.some(x => x.o.star)) out.star = true;
    const best = overl.sort((a, b) => b.ov - a.ov)[0];
    if (best && best.o.zh && similar(best.o.en, nl.en) >= 0.9) out.zh = best.o.zh;
    else { out.zh = ''; out.needsTranslate = true; }
    return out;
  });
}

/**
 * refineSession(dir, {model='large-v3-turbo', onProgress(pct, phase), threads=8, useVad=true, language='en', prompt})
 * -> {lines, elapsedSec, audioSec, model, changed}
 */
export async function refineSession(dir, { model = 'large-v3-turbo', onProgress = () => {}, threads = 8, useVad = true, language = 'en', prompt = "Hello, welcome to today's lecture." } = {}) {
  const t0 = Date.now();
  const audio = path.join(dir, 'audio.m4a');
  const tFile = path.join(dir, 'transcript.json');
  const liveFile = path.join(dir, 'transcript.live.json');
  await fs.access(audio);
  await setStatus(dir, 'refining');
  const work = await fs.mkdtemp(path.join(dir, '.refine-'));
  try {
    onProgress(0, 'prepare');
    const modelPath = await ensureModel(model);
    const vadPath = useVad ? await ensureVad() : null;
    const wav = path.join(work, 'a.wav');
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', audio, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    const outBase = path.join(work, 'out');
    const args = ['-m', modelPath, '-f', wav, '-l', language, '-t', String(threads), '-ojf', '-of', outBase, '-pp'];
    // an initial prompt is needed: with --vad, whisper.cpp 1.8 otherwise outputs lowercase text without punctuation
    if (prompt) args.push('--prompt', prompt);
    if (vadPath) args.push('--vad', '-vm', vadPath);
    let last = -1;
    await run('whisper-cli', args, s => {
      for (const m of s.matchAll(/progress\s*=\s*(\d+)%/g)) {
        const p = Math.min(99, +m[1]);
        if (p !== last) { last = p; onProgress(p, 'transcribe'); }
      }
    });
    const j = JSON.parse(await fs.readFile(outBase + '.json', 'utf8'));
    const newLines = splitSentences(tokensFromWhisper(j, vadPath ? await speechRegions(wav) : []));
    const old = await readJSON(tFile, { lines: [] });
    if (!existsSync(liveFile) && old.lines?.length) await writeAtomic(liveFile, old);
    const oldSrc = existsSync(liveFile) ? (await readJSON(liveFile, old)) : old;
    // prefer the current transcript for stars/zh (user may have starred after a previous refine)
    const lines = mergeOld(newLines, (old.lines?.length ? old : oldSrc).lines || []);
    await writeAtomic(tFile, { ...old, lines, refined: { model, at: new Date().toISOString(), vad: !!vadPath } });
    const audioSec = j.transcription?.length ? j.transcription.at(-1).offsets.to / 1000 : 0;
    await setStatus(dir, 'done');
    onProgress(100, 'done');
    return { lines, elapsedSec: (Date.now() - t0) / 1000, audioSec, model, changed: lines.filter(l => l.needsTranslate).length };
  } catch (e) {
    await setStatus(dir, 'done', { refineError: String(e.message || e) }).catch(se => console.error(`[refine] 寫入失敗狀態也失敗：${se.message}`));
    throw e;
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}
