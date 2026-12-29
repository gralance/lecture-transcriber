// 本地翻译模型：llama.cpp 的 llama-server（只在 provider=local 时启动，切走就关掉）
import { spawn } from "node:child_process";
import fs from "node:fs";

// model 可以是字串或函式（每次启动时取当前设定的 gguf）；换模型时 ensure() 会先关掉旧的再重启
export function createLlama({ port, model, args = [] }) {
  let proc = null, ready = null, cur = "";
  const want = () => (typeof model === "function" ? model() : model);
  const base = `http://127.0.0.1:${port}`;
  function ensure() {
    const m = want();
    if (ready && cur === m) return ready;
    if (ready) stop();
    cur = m;
    const model = m;
    if (!fs.existsSync(model)) return Promise.reject(new Error("找不到本地模型：" + model));
    const extra = (process.env.LLAMA_ARGS || "").split(/\s+/).filter(Boolean);
    proc = spawn(process.env.LLAMA_SERVER || "llama-server", ["-m", model, "--host", "127.0.0.1", "--port", String(port), "-ngl", "99", "-c", "2048", "-np", "1", "--no-webui", ...args, ...extra], { stdio: ["ignore", "ignore", "pipe"] });
    proc.stderr.on("data", (d) => { if (process.env.DEBUG) process.stderr.write(d); });
    const p = proc;
    p.on("exit", (c) => { if (proc === p) { proc = null; ready = null; console.log(`[llama] 结束 (${c})`); } });
    console.log("[llama] 启动本地翻译模型：" + model.split("/").pop());
    const t0 = Date.now();
    ready = new Promise((res, rej) => {
      const poll = setInterval(async () => {
        if (proc !== p) { clearInterval(poll); return rej(new Error("llama-server 启动失败")); }
        try { const r = await fetch(base + "/health"); if (r.ok) { clearInterval(poll); console.log(`[llama] 就绪（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`); res(base); } } catch {}
      }, 300);
    });
    ready.catch(() => {});
    return ready;
  }
  function stop() { if (proc) { const p = proc; proc = null; ready = null; try { p.kill(); } catch {} console.log("[llama] 已关闭"); } }
  return { ensure, stop, get pid() { return proc?.pid; }, get running() { return !!proc; } };
}
