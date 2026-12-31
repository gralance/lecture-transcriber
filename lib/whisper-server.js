import { spawn } from "node:child_process";
import { startsCJK, endsCJK } from "./lang.js";

export const RATE = 16000;
export const HALLUCINATION =
  /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|bye\.?|hmm+\.?|um+\.?|uh+\.?|\.+|♪+)$/i;
const REQUEST_TIMEOUT_MS = 30000;

export function toWav(int16, rate = RATE) {
  const b = Buffer.alloc(44 + int16.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + int16.length * 2, 4);
  b.write("WAVE", 8);
  b.write("fmt ", 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(int16.length * 2, 40);
  Buffer.from(int16.buffer, int16.byteOffset, int16.length * 2).copy(b, 44);
  return b;
}

export const audioCtxFor = (samples) =>
  Math.min(1500, Math.ceil(Math.max(512, (samples / RATE) * 50 + 200) / 64) * 64);

export function wordsFromVerboseJson(j) {
  const words = [];
  for (const seg of j.segments || []) {
    if (seg.no_speech_prob > 0.8 && HALLUCINATION.test(String(seg.text).trim())) continue;
    for (const w of seg.words || []) {
      const t = String(w.word ?? "");
      if (!t.trim() || /^\s*\[/.test(t)) continue;
      const continuesPrev = words.length && !/^\s/.test(t) && !(startsCJK(t) && endsCJK(words.at(-1).text));
      if (continuesPrev) {
        const p = words.at(-1);
        p.text += t;
        p.end = +w.end;
      } else words.push({ text: t.trim(), start: +w.start, end: +w.end });
    }
  }
  return words;
}

export const whisperServerArgs = (model, port, threads) => [
  "-m",
  model,
  "--host",
  "127.0.0.1",
  "--port",
  String(port),
  "-l",
  "en",
  "-t",
  String(threads),
  "-nf",
  "-sns",
  "-nlp",
];

export function inferenceForm(int16, prompt, language) {
  const fd = new FormData();
  fd.append("file", new Blob([toWav(int16)], { type: "audio/wav" }), "a.wav");
  fd.append("response_format", "verbose_json");
  fd.append("temperature", "0");
  fd.append("language", language === "auto" ? "auto" : "en");
  if (prompt) fd.append("prompt", prompt);
  fd.append("audio_ctx", String(audioCtxFor(int16.length)));
  return fd;
}

async function transcribe(W, int16, prompt) {
  const r = await fetch(W.base + "/inference", {
    method: "POST",
    body: inferenceForm(int16, prompt, W.getLanguage()),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`whisper ${r.status}`);
  return wordsFromVerboseJson(await r.json());
}

async function warmup(W) {
  try {
    await transcribe(W, new Int16Array(RATE));
  } catch (e) {
    W.log.error("[whisper] 暖機失敗：", e.message);
  }
}

function pollHealth(W, p) {
  const poll = setInterval(async () => {
    try {
      const r = await fetch(W.base + "/health");
      if (r.ok && W.proc === p) {
        W.ready = true;
        clearInterval(poll);
        W.log.log("[whisper] 模型已就緒");
        warmup(W);
      }
    } catch {}
  }, 500);
  return poll;
}

function restarter(W, p, poll) {
  let restarted = false;
  return (why) => {
    clearInterval(poll);
    if (W.proc === p) {
      W.proc = null;
      W.ready = false;
    }
    if (W.stopped || restarted) return;
    restarted = true;
    W.log.error(`[whisper] ${why}，3 秒後重啟`);
    W.restartTimer = setTimeout(() => start(W), 3000);
  };
}

function start(W) {
  if (W.stopped) return;
  const p = spawn(
    process.env.WHISPER_SERVER || "whisper-server",
    whisperServerArgs(W.model, W.port, W.threads),
    {
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  W.proc = p;
  p.stderr.on("data", (d) => {
    if (process.env.DEBUG) process.stderr.write(d);
  });
  const poll = pollHealth(W, p);
  const restart = restarter(W, p, poll);
  p.on("error", (e) => restart(`無法啟動：${e.message}`));
  p.on("exit", (code) => restart(`結束 (${code})`));
}

function stop(W) {
  W.stopped = true;
  clearTimeout(W.restartTimer);
  try {
    W.proc?.kill();
  } catch (e) {
    W.log.error("[whisper] 關閉失敗：", e.message);
  }
}

export function createWhisperServer({ port, model, threads = 8, getLanguage = () => "en", log = console }) {
  const W = { port, model, threads, getLanguage, log, base: `http://127.0.0.1:${port}` };
  Object.assign(W, { proc: null, ready: false, stopped: false, restartTimer: null });
  return {
    start: () => start(W),
    stop: () => stop(W),
    transcribe: (int16, prompt) => transcribe(W, int16, prompt),
    get ready() {
      return W.ready;
    },
  };
}
