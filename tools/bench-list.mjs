import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createSessionStore } from "../lib/session-store.js";
import { createRoutes } from "../lib/routes.js";
import { sortRows } from "../lib/table-sort.js";

const LOG = "[bench-list]";
const N = +process.argv[2] || 10000;
const SHOTS = process.argv[3] ? path.resolve(process.argv[3]) : "";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const COURSES = ["統計學", "線性代數", "PHYS 101", "經濟學原理", "CS 61A", "微積分"];
const ms = (t0) => +(performance.now() - t0).toFixed(1);

async function generateSessions(root) {
  for (const c of COURSES) await fsp.mkdir(path.join(root, c), { recursive: true });
  const jobs = [];
  for (let i = 0; i < N; i++) {
    const dir = path.join(root, COURSES[i % COURSES.length], `s${i}`);
    const meta = {
      title:
        i % 97
          ? `第 ${(i % 52) + 1} 週 課程 ${i}`
          : `很長很長的課堂名稱，用來測試截斷與提示 Lecture ${i} on Thermodynamics`,
      course: COURSES[i % COURSES.length],
      createdAt: new Date(2020, 0, 1 + ((i * 7919) % 2500)).toISOString(),
      status: i % 13 ? "done" : "interrupted",
      duration: (i * 37) % 7200,
    };
    jobs.push(fsp.mkdir(dir).then(() => fsp.writeFile(path.join(dir, "meta.json"), JSON.stringify(meta))));
    if (jobs.length >= 256) await Promise.all(jobs.splice(0));
  }
  await Promise.all(jobs);
}
function startServer(root) {
  const store = createSessionStore(root);
  const stub = { has: () => false, get: () => null };
  const handler = createRoutes({
    store,
    live: stub,
    translator: { lastError: "" },
    zhJobs: {},
    whisper: { ready: true },
    refineQueue: { progressOf: () => null, isRunning: () => false },
    publicDir: path.join(REPO, "public"),
    closeLive: async () => {},
    onConfigSaved: () => {},
  });
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.startsWith("/web/") || p.startsWith("/tools/bench/")) {
      const f = path.join(REPO, p);
      if (!f.startsWith(REPO + path.sep) || !fs.existsSync(f)) {
        res.writeHead(404);
        return res.end();
      }
      const type =
        {
          ".html": "text/html; charset=utf-8",
          ".js": "text/javascript",
          ".css": "text/css",
          ".svg": "image/svg+xml",
          ".png": "image/png",
        }[path.extname(f)] || "application/octet-stream";
      res.writeHead(200, { "content-type": type });
      return fs.createReadStream(f).pipe(res);
    }
    handler(req, res);
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}
async function timeGet(base, url) {
  const t0 = performance.now();
  const r = await fetch(base + url);
  const body = await r.text();
  return { ms: ms(t0), kb: Math.round(body.length / 1024) };
}
let profile = "";
function waitDevToolsUrl(child) {
  return new Promise((res, rej) => {
    let log = "";
    child.stderr.on("data", (d) => {
      log += d;
      const m = log.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) res(m[1]);
    });
    setTimeout(() => rej(new Error("Chrome 沒有啟動")), 30000);
  });
}

async function connectCdp(wsUrl) {
  const targets = await (await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json/list`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let seq = 0;
  const pending = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    pending.get(m.id)?.(m);
    pending.delete(m.id);
  });
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { ws, send };
}

const evaluate = async (cdp, expression) =>
  (await cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;

async function openUrl(cdp, url, settleMs = 1500) {
  await cdp.send("Page.navigate", { url });
  for (let t = 0; t < 600 && (await evaluate(cdp, "document.readyState").catch(() => "")) !== "complete"; t++)
    await sleep(100);
  await sleep(settleMs);
}

async function waitForOut(cdp, timeoutMs = 300000) {
  for (const end = Date.now() + timeoutMs; Date.now() < end; await sleep(200)) {
    const text = await evaluate(cdp, "document.getElementById('out')?.textContent || ''");
    if (text.startsWith("{")) return JSON.parse(text);
  }
  throw new Error("測試頁逾時");
}

const deviceMetrics = (width, height) => ({ width, height, deviceScaleFactor: 1, mobile: width < 900 });

async function screenshot(cdp, file, width, height) {
  await cdp.send("Emulation.setDeviceMetricsOverride", deviceMetrics(width, height));
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
}

async function openChrome() {
  const child = spawn(CHROME, [
    "--headless=new",
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ]);
  const cdp = await connectCdp(await waitDevToolsUrl(child));
  const close = async () => {
    cdp.ws.close();
    const exited = new Promise((r) => child.on("exit", r));
    child.kill("SIGTERM");
    await exited;
  };
  return {
    send: cdp.send,
    open: (url, settleMs) => openUrl(cdp, url, settleMs),
    waitForOut: (timeoutMs) => waitForOut(cdp, timeoutMs),
    screenshot: (file, width, height) => screenshot(cdp, file, width, height),
    close,
  };
}

const SHOT_SIZES = [
  [1440, 900],
  [820, 1180],
  [390, 844],
];
const SHOT_PAGES = [
  ["personal", "/"],
  ["web", "/web/index.html"],
];

async function takeScreenshots(browser, base) {
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const [w, h] of SHOT_SIZES)
    for (const [name, page] of SHOT_PAGES) {
      const file = path.join(SHOTS, `${name}-${w}.png`);
      await browser.send("Emulation.setDeviceMetricsOverride", deviceMetrics(w, h));
      await browser.open(base + page);
      await browser.screenshot(file, w, h);
      console.log(`${LOG} 截圖 ${file}`);
    }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lt-bench-list-"));
profile = fs.mkdtempSync(path.join(os.tmpdir(), "lt-bench-chrome-"));
const server = await startServer(root);
const base = `http://127.0.0.1:${server.address().port}`;
try {
  let t0 = performance.now();
  await generateSessions(root);
  console.log(`${LOG} 產生 ${N} 堂假課堂 ${ms(t0)} ms → ${root}`);

  const api = {
    cold: await timeGet(base, "/api/sessions"),
    warm: await timeGet(base, "/api/sessions"),
    warm2: await timeGet(base, "/api/sessions"),
    page: await timeGet(base, "/api/sessions?sort=title&order=asc&offset=0&limit=100"),
  };
  console.log(`${LOG} /api/sessions`, api);

  const metas = JSON.parse(await (await fetch(base + "/api/sessions")).text());
  const sortTimes = {};
  for (const col of [
    { key: "title", type: "text" },
    { key: "course", type: "text" },
    { key: "duration", type: "number" },
    { key: "createdAt", type: "number", sortValue: (s) => Date.parse(s.createdAt) },
  ]) {
    t0 = performance.now();
    sortRows(metas, col, "asc");
    sortTimes[col.key] = ms(t0);
  }
  console.log(`${LOG} Node sortRows ${metas.length} 筆`, sortTimes);

  if (!fs.existsSync(CHROME)) {
    console.log(`${LOG} 找不到 Chrome，略過瀏覽器測試`);
    process.exit(0);
  }
  const browser = await openChrome();
  try {
    await browser.open(`${base}/tools/bench/table.html?n=${N}`, 0);
    console.log(`${LOG} 表格（Chrome）`, await browser.waitForOut());
    await browser.open(`${base}/tools/bench/seed-web.html?n=${N}`, 0);
    console.log(`${LOG} Web 版 IndexedDB`, await browser.waitForOut());
    if (SHOTS) await takeScreenshots(browser, base);
  } finally {
    await browser.close();
  }
} finally {
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(profile, { recursive: true, force: true });
}
