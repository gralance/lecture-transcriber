import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { exportSession } from "./export.js";
import { searchAll } from "./search.js";
import { saveConfig, publicConfig, importExtensionKey, getConfig } from "./config.js";
import { testConnection, normalizeBaseUrl } from "./oa-client.js";
import { pipeline } from "node:stream/promises";
import {
  parseByteRange,
  isInside,
  isSameOriginLocal,
  readJsonBody,
  HttpError,
  APP_CSP,
  EXPORT_CSP,
  SECURITY_HEADERS,
} from "./http-util.js";
import { sortRows } from "./table-sort.js";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".m4a": "audio/mp4",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const sendJson = (res, code, o) => {
  res.writeHead(code, { ...SECURITY_HEADERS, "content-type": "application/json" });
  res.end(JSON.stringify(o));
};
const MAX_BODY_BYTES = 32 << 20;
const readBody = (req) => readJsonBody(req, MAX_BODY_BYTES);
export function validateSessionPatch(b) {
  if (
    b.lines !== undefined &&
    !(Array.isArray(b.lines) && b.lines.every((l) => l && typeof l === "object" && typeof l.en === "string"))
  )
    throw new HttpError(400, "lines must be an array of { en: string }");
  for (const k of ["title", "course"])
    if (b[k] !== undefined && typeof b[k] !== "string") throw new HttpError(400, `${k} must be a string`);
}
const SESSION_SORT_COLUMNS = {
  title: { key: "title", type: "text" },
  course: { key: "course", type: "text" },
  duration: { key: "duration", type: "number" },
  createdAt: { key: "createdAt", type: "number", sortValue: (s) => Date.parse(s.createdAt) },
  status: { key: "status", type: "text" },
};
const MAX_PAGE_SIZE = 5000;
export function pageOfSessions(sessions, searchParams) {
  if (!["sort", "order", "offset", "limit"].some((k) => searchParams.has(k))) return null;
  const column = SESSION_SORT_COLUMNS[searchParams.get("sort")] || SESSION_SORT_COLUMNS.createdAt;
  const order = searchParams.get("order") === "asc" ? "asc" : "desc";
  const offset = Math.max(0, parseInt(searchParams.get("offset"), 10) || 0);
  const limit = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, parseInt(searchParams.get("limit"), 10) || MAX_PAGE_SIZE),
  );
  return {
    total: sessions.length,
    offset,
    items: sortRows(sessions, column, order).slice(offset, offset + limit),
  };
}
const byNewestFirst = (a, b) => {
  const x = a.createdAt || "",
    y = b.createdAt || "";
  return x < y ? 1 : x > y ? -1 : 0;
};

const SESSION_ROUTE = /^\/api\/sessions\/([\w-]+)(\/audio|\/restore|\/export|\/refine|\/translate)?$/;

async function listSessions({ store, live, refineQueue }) {
  const out = [];
  for (const { dir, id, meta } of await store.listSessionMetas()) {
    const s = { id, ...meta, refine: refineQueue.progressOf(dir) };
    if (s.status === "recording" && !live.has(id)) s.status = "interrupted";
    out.push(s);
  }
  return out.sort(byNewestFirst);
}

async function listSessionsRoute(app, res, u) {
  const t0 = performance.now();
  const sessions = await listSessions(app);
  const body = pageOfSessions(sessions, u.searchParams) || sessions;
  const ms = performance.now() - t0;
  if (ms > 200) console.log(`[api] 列出 ${sessions.length} 堂課花了 ${ms.toFixed(0)} ms`);
  sendJson(res, 200, body);
}

export function exportRequest(searchParams) {
  const sp = searchParams;
  const format = sp.get("format") || "txt";
  const custom = sp.has("lang") || sp.has("ts") || sp.has("starred");
  const opts = custom
    ? {
        lang: sp.get("lang") || "en",
        timestamps: sp.get("ts") !== "0",
        starredOnly: sp.get("starred") === "1",
      }
    : undefined;
  const lang = opts?.lang || (format.startsWith("bilingual") ? "both" : "en");
  return { format, opts, lang };
}

export function contentDisposition(filename) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

async function translateBeforeExport({ store, zhJobs }, dir) {
  await zhJobs
    .translateMissing(dir)
    .catch((e) => console.error(`[api] ${store.label(dir)} 匯出前翻譯失敗：`, e.message));
  await zhJobs.waitIdle(dir, 60000);
}

async function exportRoute(app, res, id, dir, u) {
  const { format, opts, lang } = exportRequest(u.searchParams);
  if (lang !== "en" && publicConfig().hasKey && !app.live.has(id)) await translateBeforeExport(app, dir);
  const e = await exportSession(dir, format, opts);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "content-security-policy": EXPORT_CSP,
    "content-type": e.mime,
    "content-disposition": contentDisposition(e.filename),
  });
  res.end(e.data);
}

async function streamFile(res, f, range) {
  try {
    await pipeline(fs.createReadStream(f, range), res);
  } catch (e) {
    if (e.code !== "ERR_STREAM_PREMATURE_CLOSE")
      console.error(`[api] 串流 ${path.basename(f)} 失敗：`, e.message);
  }
}

export function audioResponse(rangeHeader, size) {
  const range = parseByteRange(rangeHeader, size);
  if (range?.invalid) return { status: 416, headers: { "content-range": `bytes */${size}` } };
  if (!range)
    return {
      status: 200,
      headers: { "content-type": "audio/mp4", "content-length": size, "accept-ranges": "bytes" },
    };
  const { start, end } = range;
  const headers = {
    "content-type": "audio/mp4",
    "content-range": `bytes ${start}-${end}/${size}`,
    "accept-ranges": "bytes",
    "content-length": end - start + 1,
  };
  return { status: 206, headers, range: { start, end } };
}

async function audioRoute(app, req, res, dir) {
  const f = app.store.file(dir, "audio.m4a");
  const st = await fsp.stat(f);
  const r = audioResponse(req.headers.range, st.size);
  res.writeHead(r.status, r.headers);
  if (r.status === 416) return res.end();
  return streamFile(res, f, r.range);
}

async function getSessionRoute({ store, refineQueue, zhJobs }, res, id, dir) {
  const t = await store.readTranscript(dir);
  const notes = await fsp.readFile(store.file(dir, "notes.md"), "utf8").catch(() => "");
  sendJson(res, 200, {
    id,
    ...(await store.readMeta(dir)),
    lines: t.lines,
    refined: t.refined || null,
    refine: refineQueue.progressOf(dir),
    zhPending: zhJobs.pending(dir),
    notes,
    hasAudio: fs.existsSync(store.file(dir, "audio.m4a")),
    dir,
  });
}

export function keepTranslations(oldLines, newLines) {
  return newLines.map((l) => {
    const o = oldLines?.[l.i];
    return o && o.en === l.en && o.zh && !l.zh ? { ...l, zh: o.zh, needsTranslate: undefined } : l;
  });
}

async function patchLines({ store }, dir, lines) {
  await store.updateTranscript(dir, (t) => {
    t.lines = keepTranslations(t.lines, lines);
  });
  await store.writeExports(dir);
}

async function patchTitle({ store }, dir, title) {
  await store.updateMeta(dir, (m) => {
    m.title = title;
  });
  await store.writeExports(dir);
}

async function patchSessionRoute(app, req, res, id, dir) {
  const b = await readBody(req);
  validateSessionPatch(b);
  if (b.lines) {
    if (app.refineQueue.isRunning(dir)) return sendJson(res, 409, { error: "精修中，請稍後" });
    await patchLines(app, dir, b.lines);
  }
  if (b.title) await patchTitle(app, dir, b.title);
  if (typeof b.course === "string") return moveCourseRoute(app, res, id, dir, b.course);
  sendJson(res, 200, { ok: true });
}

async function moveCourseRoute({ store, live, refineQueue }, res, id, dir, course) {
  if (live.has(id) || refineQueue.progressOf(dir))
    return sendJson(res, 409, { error: "錄音或精修中，請稍後再變更課程" });
  const moved = await store.moveToCourse(dir, course);
  console.log(`[api] ${store.label(dir)} → ${store.label(moved)}`);
  sendJson(res, 200, { ok: true, id: store.idOf(moved) });
}

async function deleteSessionRoute(app, res, id, dir) {
  const { store, live } = app;
  if (store.isTrashed(dir)) {
    await store.deleteForever(dir);
    return sendJson(res, 200, { ok: true });
  }
  const s = live.get(id);
  if (s)
    await app
      .closeLive(id, s)
      .catch((e) => console.error(`[api] ${store.label(dir)} 刪除前結束錄音失敗：`, e.message));
  await store.moveToTrash(dir);
  console.log(`[api] ${store.label(dir)} 移到垃圾桶`);
  sendJson(res, 200, { ok: true });
}

async function translateRoute({ zhJobs }, req, res, dir) {
  if (req.method !== "POST") return sendJson(res, 405, {});
  const queued = await zhJobs.translateMissing(dir);
  return sendJson(res, 200, { queued, pending: zhJobs.pending(dir), ...publicConfig() });
}

async function refineRoute({ store, live, refineQueue }, req, res, id, dir) {
  if (req.method !== "POST") return sendJson(res, 405, {});
  if (live.has(id)) return sendJson(res, 409, { error: "錄音中，無法精修" });
  if (!fs.existsSync(store.file(dir, "audio.m4a"))) return sendJson(res, 400, { error: "沒有音檔" });
  await refineQueue.enqueue(dir);
  return sendJson(res, 200, { ok: true });
}

async function restoreRoute({ store }, res, dir) {
  await store.restoreFromTrash(dir);
  return sendJson(res, 200, { ok: true });
}

const SUB_ROUTES = {
  "/restore": (app, req, res, u, id, dir) => restoreRoute(app, res, dir),
  "/export": (app, req, res, u, id, dir) => exportRoute(app, res, id, dir, u),
  "/audio": (app, req, res, u, id, dir) => audioRoute(app, req, res, dir),
  "/translate": (app, req, res, u, id, dir) => translateRoute(app, req, res, dir),
  "/refine": (app, req, res, u, id, dir) => refineRoute(app, req, res, id, dir),
};

const SESSION_METHODS = {
  GET: (app, req, res, id, dir) => getSessionRoute(app, res, id, dir),
  PATCH: (app, req, res, id, dir) => patchSessionRoute(app, req, res, id, dir),
  DELETE: (app, req, res, id, dir) => deleteSessionRoute(app, res, id, dir),
};

async function sessionRoute(app, req, res, u, id, sub) {
  const dir = app.store.dirOf(id);
  if (SUB_ROUTES[sub]) return SUB_ROUTES[sub](app, req, res, u, id, dir);
  const method = SESSION_METHODS[req.method];
  if (method) return method(app, req, res, id, dir);
  sendJson(res, 405, {});
}

export function customTestTarget(b, c) {
  const baseUrl = typeof b.baseUrl === "string" && b.baseUrl.trim() ? b.baseUrl : c.customBaseUrl;
  if (typeof b.key === "string" && b.key.trim()) return { baseUrl, key: b.key.trim() };
  return { baseUrl, key: normalizeBaseUrl(baseUrl) === c.customBaseUrl ? c.customKey : "" };
}

async function testCustomRoute(b) {
  const r = await testConnection(customTestTarget(b, getConfig()));
  console.log(`[config] 測試自訂服務：${r.ok ? `成功，${r.models.length} 個模型` : "失敗：" + r.error}`);
  return r;
}

function decodePath(pathname) {
  try {
    return pathname === "/" ? "index.html" : decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, "bad path");
  }
}

async function staticFile(app, res, pathname) {
  let f = path.join(app.publicDir, decodePath(pathname));
  if (!isInside(app.publicDir, f)) return sendJson(res, 403, {});
  if (!path.extname(f)) f += ".html";
  const data = await fsp.readFile(f);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "content-security-policy": APP_CSP,
    "content-type": MIME[path.extname(f)] || "application/octet-stream",
  });
  res.end(data);
}

function statusRoute(app, res) {
  const translate = { ...publicConfig(), lastError: app.translator.lastError };
  return sendJson(res, 200, { whisperReady: app.whisper.ready, root: app.store.root, translate });
}

function importKeyRoute(app, res) {
  const r = importExtensionKey();
  if (r.ok) app.onConfigSaved();
  return sendJson(res, 200, { ...r, config: publicConfig() });
}

async function configRoute(app, req, res) {
  if (req.method !== "POST") return sendJson(res, 200, publicConfig());
  const c = saveConfig(await readBody(req));
  app.onConfigSaved();
  return sendJson(res, 200, publicConfig(c));
}

async function searchRoute({ store }, res, u) {
  const hits = await searchAll(store.root, u.searchParams.get("q") || "", { limit: 100 });
  return sendJson(
    res,
    200,
    hits.map((h) => ({ ...h, id: store.idOf(path.join(store.root, h.id)) })),
  );
}

async function createSessionRoute({ store }, req, res) {
  const b = await readBody(req);
  validateSessionPatch({ title: b.title, course: b.course });
  const { dir, meta } = await store.createSession(b);
  console.log(`[api] ${store.label(dir)} 新增`);
  return sendJson(res, 200, { id: store.idOf(dir), ...meta });
}

const API_ROUTES = [
  ["/api/status", null, (app, req, res) => statusRoute(app, res)],
  ["/api/config/import-ext-key", "POST", (app, req, res) => importKeyRoute(app, res)],
  [
    "/api/config/test-custom",
    "POST",
    async (app, req, res) => sendJson(res, 200, await testCustomRoute(await readBody(req))),
  ],
  ["/api/config", null, (app, req, res) => configRoute(app, req, res)],
  ["/api/search", null, (app, req, res, u) => searchRoute(app, res, u)],
  ["/api/sessions", "GET", (app, req, res, u) => listSessionsRoute(app, res, u)],
  ["/api/sessions", "POST", (app, req, res) => createSessionRoute(app, req, res)],
  ["/api/trash", "GET", async (app, req, res) => sendJson(res, 200, await app.store.listTrash())],
];

export const findApiRoute = (pathname, method) =>
  API_ROUTES.find(([p, m]) => p === pathname && (m === null || m === method))?.[2] || null;

async function route(app, req, res, u) {
  const p = u.pathname;
  const api = findApiRoute(p, req.method);
  if (api) return api(app, req, res, u);
  const m = p.match(SESSION_ROUTE);
  if (m) return sessionRoute(app, req, res, u, m[1], m[2]);
  return staticFile(app, res, p);
}

export function errorStatus(e) {
  if (e.status) return e.status;
  if (e.code === "ENOENT") return 404;
  return e.message === "bad id" ? 400 : 500;
}

async function handle(app, req, res) {
  const u = new URL(req.url, "http://x");
  if (!isSameOriginLocal(req.headers)) {
    const { host, origin } = req.headers;
    console.warn(`[api] 拒絕非本機來源：${req.method} ${u.pathname} host=${host} origin=${origin}`);
    return sendJson(res, 403, { error: "forbidden origin" });
  }
  try {
    await route(app, req, res, u);
  } catch (e) {
    const code = errorStatus(e);
    if (code === 500) console.error(`[api] ${req.method} ${u.pathname} 失敗：`, e);
    if (!res.headersSent) sendJson(res, code, { error: String(e.message || e) });
    else res.destroy();
  }
}

export function createRoutes(app) {
  return (req, res) => handle(app, req, res);
}
