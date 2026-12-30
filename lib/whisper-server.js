// whisper.cpp 的 whisper-server：模型常駐 GPU，當掉 3 秒後自動重啟
// transcribe(int16) 把一段 16 kHz 單聲道 PCM 轉成詞 [{text, start, end}]（相對這段音訊的秒數）
import { spawn } from "node:child_process";
import { startsCJK, endsCJK } from "./lang.js";

export const RATE = 16000;
/** Whisper 在靜音上常見的幻覺句 */
export const HALLUCINATION = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|you|bye\.?|hmm+\.?|um+\.?|uh+\.?|\.+|♪+)$/i;
const REQUEST_TIMEOUT_MS = 30000; // whisper-server 卡住時不要讓轉寫回圈永遠停住

/** 16-bit PCM → WAV 檔內容 */
export function toWav(int16, rate = RATE) {
  const b = Buffer.alloc(44 + int16.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + int16.length * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36);
  b.writeUInt32LE(int16.length * 2, 40);
  Buffer.from(int16.buffer, int16.byteOffset, int16.length * 2).copy(b, 44);
  return b;
}

/**
 * 關鍵加速：encoder 只算實際音長，不補滿 30 秒（1500 = 30 秒）。
 * 太小會讓 Whisper 幻覺、無限重複，實測下限 512（約 10 秒）才穩。
 */
export const audioCtxFor = (samples) => Math.min(1500, Math.ceil(Math.max(512, (samples / RATE) * 50 + 200) / 64) * 64);

/** whisper-server 的 verbose_json → 詞。whisper.cpp 的 words 其實是 token：開頭沒空格的要併到前一個詞 */
export function wordsFromVerboseJson(j) {
  const words = [];
  for (const seg of j.segments || []) {
    if (seg.no_speech_prob > 0.8 && HALLUCINATION.test(String(seg.text).trim())) continue;
    for (const w of seg.words || []) {
      const t = String(w.word ?? "");
      if (!t.trim() || /^\s*\[/.test(t)) continue;
      // 中文字各自成詞（中文沒有空格，否則整句會變一個詞）
      const continuesPrev = words.length && !/^\s/.test(t) && !(startsCJK(t) && endsCJK(words.at(-1).text));
      if (continuesPrev) { const p = words.at(-1); p.text += t; p.end = +w.end; }
      else words.push({ text: t.trim(), start: +w.start, end: +w.end });
    }
  }
  return words;
}

/** getLanguage() → "en" | "auto"（設定「語言」：只聽英文 / 自動多語言） */
export function createWhisperServer({ port, model, threads = 8, getLanguage = () => "en", log = console }) {
  const base = `http://127.0.0.1:${port}`;
  let proc = null, ready = false, stopped = false, restartTimer = null;

  function start() {
    if (stopped) return; // stop() 之後排定的重啟不要再生出孤兒 whisper-server
    const p = spawn(process.env.WHISPER_SERVER || "whisper-server",
      ["-m", model, "--host", "127.0.0.1", "--port", String(port), "-l", "en", "-t", String(threads), "-nf", "-sns", "-nlp"],
      { stdio: ["ignore", "ignore", "pipe"] });
    proc = p;
    p.stderr.on("data", (d) => { if (process.env.DEBUG) process.stderr.write(d); });
    // 就緒判定：輪詢 /health（模型載入完成後回 {"status":"ok"}）
    const poll = setInterval(async () => {
      try {
        const r = await fetch(base + "/health");
        if (r.ok && proc === p) { ready = true; clearInterval(poll); log.log("[whisper] 模型已就緒"); warmup(); }
      } catch { /* 模型還在載入：下次再試 */ }
    }, 500);
    // 找不到執行檔等啟動失敗會發 error（不一定有 exit）；沒有監聽的話整個伺服器會崩潰
    let restarted = false;
    const restart = (why) => {
      clearInterval(poll);
      if (proc === p) { proc = null; ready = false; }
      if (stopped || restarted) return;
      restarted = true;
      log.error(`[whisper] ${why}，3 秒後重啟`);
      restartTimer = setTimeout(start, 3000);
    };
    p.on("error", (e) => restart(`無法啟動：${e.message}`));
    p.on("exit", (code) => restart(`結束 (${code})`));
  }
  function stop() {
    stopped = true;
    clearTimeout(restartTimer);
    try { proc?.kill(); } catch (e) { log.error("[whisper] 關閉失敗：", e.message); }
  }
  async function warmup() { try { await transcribe(new Int16Array(RATE)); } catch (e) { log.error("[whisper] 暖機失敗：", e.message); } }

  async function transcribe(int16, prompt) {
    const fd = new FormData();
    fd.append("file", new Blob([toWav(int16)], { type: "audio/wav" }), "a.wav");
    fd.append("response_format", "verbose_json");
    fd.append("temperature", "0");
    fd.append("language", getLanguage() === "auto" ? "auto" : "en");
    if (prompt) fd.append("prompt", prompt);
    fd.append("audio_ctx", String(audioCtxFor(int16.length)));
    const r = await fetch(base + "/inference", { method: "POST", body: fd, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!r.ok) throw new Error(`whisper ${r.status}`);
    return wordsFromVerboseJson(await r.json());
  }

  return { start, stop, transcribe, get ready() { return ready; } };
}
