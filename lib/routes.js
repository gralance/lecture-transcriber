// HTTP API 與靜態檔案（public/）
//   GET  /api/status                        whisper 是否就緒、翻譯設定
//   GET|POST /api/config                    翻譯設定（絕不回傳 key 本身）
//   POST /api/config/import-ext-key         使用者按鈕觸發：從 FastTranslate 擴充套件匯入 OpenAI key（只回傳末四碼）
//   POST /api/config/test-custom            {baseUrl?, key?}（省略 = 用已存的設定）→ GET {base}/models → {ok, models} 或 {ok:false, error}
//   GET  /api/search?q=                     全文搜尋
//   GET|POST /api/sessions                  列出 / 新增課堂
//                                           GET 可加 ?sort=title|course|duration|createdAt|status&order=asc|desc&offset=&limit=
//                                           （有任一參數時回傳 { total, offset, items }，否則回傳整個陣列，新的在前）
//   GET  /api/trash                         垃圾桶
//   /api/sessions/<id>                      GET 內容 / PATCH 逐字稿、標題 / DELETE 移到垃圾桶（垃圾桶裡再刪 = 永久刪除）
//   /api/sessions/<id>/audio|restore|export|refine|translate
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { exportSession } from "./export.js";
import { searchAll } from "./search.js";
import { saveConfig, publicConfig, importExtensionKey, getConfig } from "./config.js";
import { testConnection, normalizeBaseUrl } from "./oa-client.js";
import { pipeline } from "node:stream/promises";
import { parseByteRange, isInside, isSameOriginLocal, readJsonBody, HttpError, APP_CSP, EXPORT_CSP, SECURITY_HEADERS } from "./http-util.js";
import { sortRows } from "./table-sort.js";

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".m4a": "audio/mp4", ".svg": "image/svg+xml", ".png": "image/png" };
const sendJson = (res, code, o) => { res.writeHead(code, { ...SECURITY_HEADERS, "content-type": "application/json" }); res.end(JSON.stringify(o)); };
/** 逐字稿 PATCH 可能有上萬行，上限放寬到 32 MB */
const MAX_BODY_BYTES = 32 << 20;
const readBody = (req) => readJsonBody(req, MAX_BODY_BYTES);
/** PATCH /api/sessions/<id> 的本文檢查：lines 必須是 [{ en: string, ... }]，title / course 必須是字串 */
export function validateSessionPatch(b) {
  if (b.lines !== undefined && !(Array.isArray(b.lines) && b.lines.every((l) => l && typeof l === "object" && typeof l.en === "string")))
    throw new HttpError(400, "lines must be an array of { en: string }");
  for (const k of ["title", "course"]) if (b[k] !== undefined && typeof b[k] !== "string") throw new HttpError(400, `${k} must be a string`);
}
/** /api/sessions?sort= 可用的欄位（與首頁表格的欄位對應） */
const SESSION_SORT_COLUMNS = {
  title: { key: "title", type: "text" },
  course: { key: "course", type: "text" },
  duration: { key: "duration", type: "number" },
  createdAt: { key: "createdAt", type: "number", sortValue: (s) => Date.parse(s.createdAt) },
  status: { key: "status", type: "text" },
};
const MAX_PAGE_SIZE = 5000;
/** ?sort=&order=&offset=&limit= → 排序後的一頁；沒有這些參數 → null（回傳整個陣列） */
export function pageOfSessions(sessions, searchParams) {
  if (!["sort", "order", "offset", "limit"].some((k) => searchParams.has(k))) return null;
  const column = SESSION_SORT_COLUMNS[searchParams.get("sort")] || SESSION_SORT_COLUMNS.createdAt;
  const order = searchParams.get("order") === "asc" ? "asc" : "desc";
  const offset = Math.max(0, parseInt(searchParams.get("offset"), 10) || 0);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, parseInt(searchParams.get("limit"), 10) || MAX_PAGE_SIZE));
  return { total: sessions.length, offset, items: sortRows(sessions, column, order).slice(offset, offset + limit) };
}
// ISO 時間字串直接比大小（比 localeCompare 快很多，1 萬筆時差幾十 ms）
const byNewestFirst = (a, b) => { const x = a.createdAt || "", y = b.createdAt || ""; return x < y ? 1 : x > y ? -1 : 0; };

const SESSION_ROUTE = /^\/api\/sessions\/([\w-]+)(\/audio|\/restore|\/export|\/refine|\/translate)?$/;

/** app: { store, live, closeLive(id, s), translator, zhJobs, refineQueue, whisper, publicDir, onConfigSaved() } */
export function createRoutes(app) {
  const { store, live, translator, zhJobs, refineQueue } = app;

  /** 首頁清單：meta 來自 store 的快取（不讀逐字稿），1 萬堂課也很快 */
  async function listSessions() {
    const out = [];
    for (const { dir, id, meta } of await store.listSessionMetas()) {
      const s = { id, ...meta, refine: refineQueue.progressOf(dir) };
      if (s.status === "recording" && !live.has(id)) s.status = "interrupted";
      out.push(s);
    }
    return out.sort(byNewestFirst);
  }
  async function listSessionsRoute(res, u) {
    const t0 = performance.now();
    const sessions = await listSessions();
    const body = pageOfSessions(sessions, u.searchParams) || sessions;
    const ms = performance.now() - t0;
    if (ms > 200) console.log(`[api] 列出 ${sessions.length} 堂課花了 ${ms.toFixed(0)} ms`);
    sendJson(res, 200, body);
  }

  // ---------- /api/sessions/<id>/... ----------
  async function exportRoute(req, res, id, dir, u) {
    const sp = u.searchParams, format = sp.get("format") || "txt";
    const opts = sp.has("lang") || sp.has("ts") || sp.has("starred")
      ? { lang: sp.get("lang") || "en", timestamps: sp.get("ts") !== "0", starredOnly: sp.get("starred") === "1" } : undefined;
    const lang = opts?.lang || (format.startsWith("bilingual") ? "both" : "en");
    // 要中文：先把還沒翻的句子翻好（有設定翻譯引擎時；最多等 60 秒），翻不了的標示「（未翻譯）」
    if (lang !== "en" && publicConfig().hasKey && !live.has(id)) {
      await zhJobs.translateMissing(dir).catch((e) => console.error(`[api] ${store.label(dir)} 匯出前翻譯失敗：`, e.message));
      await zhJobs.waitIdle(dir, 60000);
    }
    const e = await exportSession(dir, format, opts);
    const ascii = e.filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
    res.writeHead(200, { ...SECURITY_HEADERS, "content-security-policy": EXPORT_CSP, "content-type": e.mime, "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(e.filename)}` });
    res.end(e.data);
  }
  async function audioRoute(req, res, dir) {
    const f = store.file(dir, "audio.m4a");
    const st = await fsp.stat(f);
    const range = parseByteRange(req.headers.range, st.size);
    if (range?.invalid) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
    if (range) {
      const { start, end } = range;
      res.writeHead(206, { "content-type": "audio/mp4", "content-range": `bytes ${start}-${end}/${st.size}`, "accept-ranges": "bytes", "content-length": end - start + 1 });
      return streamFile(res, f, { start, end });
    }
    res.writeHead(200, { "content-type": "audio/mp4", "content-length": st.size, "accept-ranges": "bytes" });
    return streamFile(res, f);
  }
  /** 串流檔案；讀檔失敗或瀏覽器中途斷線（拖動播放進度時很常見）都不會變成未處理的 error 事件 */
  async function streamFile(res, f, range) {
    try { await pipeline(fs.createReadStream(f, range), res); }
    catch (e) { if (e.code !== "ERR_STREAM_PREMATURE_CLOSE") console.error(`[api] 串流 ${path.basename(f)} 失敗：`, e.message); }
  }
  async function getSessionRoute(res, id, dir) {
    const t = await store.readTranscript(dir);
    const notes = await fsp.readFile(store.file(dir, "notes.md"), "utf8").catch(() => "");
    sendJson(res, 200, {
      id, ...(await store.readMeta(dir)), lines: t.lines, refined: t.refined || null, refine: refineQueue.progressOf(dir),
      zhPending: zhJobs.pending(dir), notes, hasAudio: fs.existsSync(store.file(dir, "audio.m4a")), dir,
    });
  }
  async function patchSessionRoute(req, res, id, dir) {
    const b = await readBody(req);
    validateSessionPatch(b);
    if (b.lines) {
      if (refineQueue.isRunning(dir)) return sendJson(res, 409, { error: "精修中，請稍後" });
      // 保留 transcript.json 其他欄位（如 refined）
      // 譯文由伺服器在背景寫入：瀏覽器送來的舊資料若 zh 是空的，保留檔案裡已有的譯文
      await store.updateTranscript(dir, (t) => {
        t.lines = b.lines.map((l) => { const o = t.lines?.[l.i]; return o && o.en === l.en && o.zh && !l.zh ? { ...l, zh: o.zh, needsTranslate: undefined } : l; });
      });
      await store.writeExports(dir);
    }
    if (b.title) { await store.updateMeta(dir, (m) => { m.title = b.title; }); await store.writeExports(dir); }
    if (typeof b.course === "string") return moveCourseRoute(res, id, dir, b.course);
    sendJson(res, 200, { ok: true });
  }
  /** 變更課程標籤 = 把課堂資料夾搬到另一個課程資料夾；id 會跟著變，回傳新的 id */
  async function moveCourseRoute(res, id, dir, course) {
    if (live.has(id) || refineQueue.progressOf(dir)) return sendJson(res, 409, { error: "錄音或精修中，請稍後再變更課程" });
    const moved = await store.moveToCourse(dir, course);
    console.log(`[api] ${store.label(dir)} → ${store.label(moved)}`);
    sendJson(res, 200, { ok: true, id: store.idOf(moved) });
  }
  async function deleteSessionRoute(res, id, dir) {
    if (store.isTrashed(dir)) { await store.deleteForever(dir); return sendJson(res, 200, { ok: true }); }
    const s = live.get(id);
    if (s) await app.closeLive(id, s).catch((e) => console.error(`[api] ${store.label(dir)} 刪除前結束錄音失敗：`, e.message));
    await store.moveToTrash(dir);
    console.log(`[api] ${store.label(dir)} 移到垃圾桶`);
    sendJson(res, 200, { ok: true });
  }
  async function sessionRoute(req, res, u, id, sub) {
    const dir = store.dirOf(id);
    switch (sub) {
      case "/restore": await store.restoreFromTrash(dir); return sendJson(res, 200, { ok: true });
      case "/export": return exportRoute(req, res, id, dir, u);
      case "/audio": return audioRoute(req, res, dir);
      case "/translate": {
        if (req.method !== "POST") return sendJson(res, 405, {});
        const queued = await zhJobs.translateMissing(dir);
        return sendJson(res, 200, { queued, pending: zhJobs.pending(dir), ...publicConfig() });
      }
      case "/refine":
        if (req.method !== "POST") return sendJson(res, 405, {});
        if (live.has(id)) return sendJson(res, 409, { error: "錄音中，無法精修" });
        if (!fs.existsSync(store.file(dir, "audio.m4a"))) return sendJson(res, 400, { error: "沒有音檔" });
        await refineQueue.enqueue(dir);
        return sendJson(res, 200, { ok: true });
    }
    if (req.method === "GET") return getSessionRoute(res, id, dir);
    if (req.method === "PATCH") return patchSessionRoute(req, res, id, dir);
    if (req.method === "DELETE") return deleteSessionRoute(res, id, dir);
    sendJson(res, 405, {});
  }

  /** 「測試連線」：伺服器端 GET {base}/models；key 沒填就用已存的 key（只有網址相同時），不回傳 key */
  async function testCustomRoute(b) {
    const c = getConfig();
    const baseUrl = typeof b.baseUrl === "string" && b.baseUrl.trim() ? b.baseUrl : c.customBaseUrl;
    // 已存的 key 只送到已存的網址（避免把 key 送到另一個網址）
    const key = typeof b.key === "string" && b.key.trim() ? b.key.trim() : normalizeBaseUrl(baseUrl) === c.customBaseUrl ? c.customKey : "";
    const r = await testConnection({ baseUrl, key });
    console.log(`[config] 測試自訂服務：${r.ok ? `成功，${r.models.length} 個模型` : "失敗：" + r.error}`);
    return r;
  }

  async function staticFile(res, pathname) {
    let rel;
    try { rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname); } catch { throw new HttpError(400, "bad path"); }
    let f = path.join(app.publicDir, rel);
    if (!isInside(app.publicDir, f)) return sendJson(res, 403, {});
    if (!path.extname(f)) f += ".html";
    const data = await fsp.readFile(f);
    res.writeHead(200, { ...SECURITY_HEADERS, "content-security-policy": APP_CSP, "content-type": MIME[path.extname(f)] || "application/octet-stream" });
    res.end(data);
  }

  async function route(req, res, u) {
    const p = u.pathname;
    if (p === "/api/status") return sendJson(res, 200, { whisperReady: app.whisper.ready, root: store.root, translate: { ...publicConfig(), lastError: translator.lastError } });
    if (p === "/api/config/import-ext-key" && req.method === "POST") {
      const r = importExtensionKey();
      if (r.ok) app.onConfigSaved();
      return sendJson(res, 200, { ...r, config: publicConfig() });
    }
    if (p === "/api/config/test-custom" && req.method === "POST") return sendJson(res, 200, await testCustomRoute(await readBody(req)));
    if (p === "/api/config") {
      if (req.method !== "POST") return sendJson(res, 200, publicConfig());
      const c = saveConfig(await readBody(req));
      app.onConfigSaved();
      return sendJson(res, 200, publicConfig(c));
    }
    if (p === "/api/search") {
      const hits = await searchAll(store.root, u.searchParams.get("q") || "", { limit: 100 });
      return sendJson(res, 200, hits.map((h) => ({ ...h, id: store.idOf(path.join(store.root, h.id)) })));
    }
    if (p === "/api/sessions" && req.method === "GET") return listSessionsRoute(res, u);
    if (p === "/api/sessions" && req.method === "POST") {
      const b = await readBody(req);
      validateSessionPatch({ title: b.title, course: b.course });
      const { dir, meta } = await store.createSession(b);
      console.log(`[api] ${store.label(dir)} 新增`);
      return sendJson(res, 200, { id: store.idOf(dir), ...meta });
    }
    if (p === "/api/trash" && req.method === "GET") return sendJson(res, 200, await store.listTrash());
    const m = p.match(SESSION_ROUTE);
    if (m) return sessionRoute(req, res, u, m[1], m[2]);
    return staticFile(res, p);
  }

  return async function handle(req, res) {
    const u = new URL(req.url, "http://x");
    if (!isSameOriginLocal(req.headers)) {
      console.warn(`[api] 拒絕非本機來源：${req.method} ${u.pathname} host=${req.headers.host} origin=${req.headers.origin}`);
      return sendJson(res, 403, { error: "forbidden origin" });
    }
    try { await route(req, res, u); }
    catch (e) {
      const code = e.status || (e.code === "ENOENT" ? 404 : e.message === "bad id" ? 400 : 500);
      if (code === 500) console.error(`[api] ${req.method} ${u.pathname} 失敗：`, e);
      if (!res.headersSent) sendJson(res, code, { error: String(e.message || e) });
      else res.destroy();
    }
  };
}
