import { spawn } from "node:child_process";
import fs from "node:fs";

const STARTUP_TIMEOUT_MS = 180000;

export function llamaArgs(modelPath, port, args = [], env = process.env) {
  const extra = (env.LLAMA_ARGS || "").split(/\s+/).filter(Boolean);
  const base = ["-m", modelPath, "--host", "127.0.0.1", "--port", String(port)];
  return [...base, "-ngl", "99", "-c", "2048", "-np", "1", "--no-webui", ...args, ...extra];
}

function spawnServer(z, modelPath) {
  const p = spawn(process.env.LLAMA_SERVER || "llama-server", llamaArgs(modelPath, z.port, z.args), {
    stdio: ["ignore", "ignore", "pipe"],
  });
  p.stderr.on("data", (d) => {
    if (process.env.DEBUG) process.stderr.write(d);
  });
  const forget = (log) => {
    if (z.proc !== p) return;
    z.proc = null;
    z.ready = null;
    log();
  };
  p.on("error", (e) => forget(() => console.error(`[llama] 無法啟動：${e.message}`)));
  p.on("exit", (c) => forget(() => console.log(`[llama] 結束 (${c})`)));
  return p;
}

function waitHealthy(z, p, t0) {
  return new Promise((res, rej) => {
    const poll = setInterval(async () => {
      const fail = (msg) => {
        clearInterval(poll);
        rej(new Error(msg));
      };
      if (z.proc !== p) return fail("llama-server 啟動失敗");
      if (Date.now() - t0 > z.startupTimeoutMs) {
        console.error("[llama] 啟動逾時");
        stop(z);
        return fail("llama-server 啟動逾時");
      }
      if ((await isHealthy(z.base)) && z.proc === p) {
        clearInterval(poll);
        console.log(`[llama] 就緒（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
        res(z.base);
      }
    }, 300);
  });
}

async function isHealthy(base) {
  try {
    return (await fetch(base + "/health")).ok;
  } catch {
    return false;
  }
}

function ensure(z) {
  const modelPath = typeof z.model === "function" ? z.model() : z.model;
  if (z.ready && z.currentModel === modelPath) return z.ready;
  if (z.ready) stop(z);
  z.currentModel = modelPath;
  if (!fs.existsSync(modelPath)) return Promise.reject(new Error("找不到本地模型：" + modelPath));
  z.proc = spawnServer(z, modelPath);
  console.log("[llama] 啟動本地翻譯模型：" + modelPath.split("/").pop());
  z.ready = waitHealthy(z, z.proc, Date.now());
  z.ready.catch(() => {});
  return z.ready;
}

function stop(z) {
  if (!z.proc) return;
  const p = z.proc;
  z.proc = null;
  z.ready = null;
  try {
    p.kill();
  } catch (e) {
    console.error("[llama] 關閉失敗：", e.message);
  }
  console.log("[llama] 已關閉");
}

export function createLlama({ port, model, args = [], startupTimeoutMs = STARTUP_TIMEOUT_MS }) {
  const z = { port, model, args, startupTimeoutMs, base: `http://127.0.0.1:${port}` };
  Object.assign(z, { proc: null, ready: null, currentModel: "" });
  return {
    ensure: () => ensure(z),
    stop: () => stop(z),
    get pid() {
      return z.proc?.pid;
    },
    get running() {
      return !!z.proc;
    },
  };
}
