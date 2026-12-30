// 本地翻譯模型：llama.cpp 的 llama-server（只在 provider=local 時啟動，切走就關掉）
import { spawn } from "node:child_process";
import fs from "node:fs";

// model 可以是字串或函式（每次啟動時取當前設定的 gguf）；換模型時 ensure() 會先關掉舊的再重啟
const STARTUP_TIMEOUT_MS = 180000; // 7B 模型冷啟動約 10–30 秒；卡住超過 3 分鐘就放棄，不讓翻譯佇列永遠等下去

export function createLlama({ port, model, args = [], startupTimeoutMs = STARTUP_TIMEOUT_MS }) {
  let proc = null, ready = null, currentModel = "";
  const wantedModel = () => (typeof model === "function" ? model() : model);
  const base = `http://127.0.0.1:${port}`;
  function ensure() {
    const modelPath = wantedModel();
    if (ready && currentModel === modelPath) return ready;
    if (ready) stop();
    currentModel = modelPath;
    if (!fs.existsSync(modelPath)) return Promise.reject(new Error("找不到本地模型：" + modelPath));
    const extra = (process.env.LLAMA_ARGS || "").split(/\s+/).filter(Boolean);
    proc = spawn(process.env.LLAMA_SERVER || "llama-server", ["-m", modelPath, "--host", "127.0.0.1", "--port", String(port), "-ngl", "99", "-c", "2048", "-np", "1", "--no-webui", ...args, ...extra], { stdio: ["ignore", "ignore", "pipe"] });
    proc.stderr.on("data", (d) => { if (process.env.DEBUG) process.stderr.write(d); });
    const p = proc;
    p.on("error", (e) => { if (proc === p) { proc = null; ready = null; console.error(`[llama] 無法啟動：${e.message}`); } }); // 例如找不到 llama-server
    p.on("exit", (c) => { if (proc === p) { proc = null; ready = null; console.log(`[llama] 結束 (${c})`); } });
    console.log("[llama] 啟動本地翻譯模型：" + modelPath.split("/").pop());
    const t0 = Date.now();
    ready = new Promise((res, rej) => {
      const poll = setInterval(async () => {
        if (proc !== p) { clearInterval(poll); return rej(new Error("llama-server 啟動失敗")); }
        if (Date.now() - t0 > startupTimeoutMs) { clearInterval(poll); console.error("[llama] 啟動逾時"); stop(); return rej(new Error("llama-server 啟動逾時")); }
        try { const r = await fetch(base + "/health"); if (r.ok && proc === p) { clearInterval(poll); console.log(`[llama] 就緒（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`); res(base); } } catch { /* 還在載入 */ }
      }, 300);
    });
    ready.catch(() => {});
    return ready;
  }
  function stop() { if (proc) { const p = proc; proc = null; ready = null; try { p.kill(); } catch (e) { console.error("[llama] 關閉失敗：", e.message); } console.log("[llama] 已關閉"); } }
  return { ensure, stop, get pid() { return proc?.pid; }, get running() { return !!proc; } };
}
