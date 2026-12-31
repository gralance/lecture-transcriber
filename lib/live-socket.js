import { WebSocketServer } from "ws";
import { RATE } from "./whisper-server.js";
import { isSameOriginLocal } from "./http-util.js";

const ORPHAN_MS = 90000;

const resumeMsg = (s) => ({ type: "resume", lines: s.lines, sec: s.samples / RATE });

export function parseControl(data) {
  try {
    return JSON.parse(String(data));
  } catch {
    return null;
  }
}

const toPcm = (data) => new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));

function rebind(s, ws) {
  clearTimeout(s.orphan);
  s.ws = ws;
  s.send(resumeMsg(s));
}

async function openSession(ctx, id, dir, ws) {
  const s = ctx.live.get(id);
  if (s?.closed) return null;
  if (s) {
    rebind(s, ws);
    return s;
  }
  const meta = await ctx.store.readMeta(dir).catch(() => null);
  if (!meta || meta.status !== "recording") return null;
  const created = ctx.createSession(ws, dir);
  ctx.live.set(id, created);
  if (created.samples) created.send(resumeMsg(created));
  return created;
}

async function closeSession(ctx, id, s) {
  try {
    await s.close();
  } finally {
    if (ctx.live.get(id) === s) ctx.live.delete(id);
  }
}

async function stopSession(ctx, conn) {
  const { s } = conn;
  try {
    await closeSession(ctx, conn.id, s);
    s.send({ type: "stopped" });
  } catch (e) {
    console.error(`${conn.tag} 結束失敗：`, e.message);
    s.send({ type: "error", message: "結束時發生錯誤：" + e.message });
  }
}

async function onMessage(ctx, conn, data, isBinary) {
  const { s } = conn;
  if (!s) return void conn.early.push([data, isBinary]);
  if (isBinary) return s.push(toPcm(data));
  const m = parseControl(data);
  if (!m) return;
  if (m.type === "star") s.setStar(m.i, m.value);
  else if (m.type === "ping") s.send({ type: "pong" });
  else if (m.type === "stop") await stopSession(ctx, conn);
}

function armOrphanTimer(ctx, conn) {
  const { s } = conn;
  if (!s || s.ws !== conn.ws || s.closed) return;
  s.orphan = setTimeout(() => {
    console.log(`${conn.tag} 斷線超過 ${ORPHAN_MS / 1000} 秒，自動結束`);
    closeSession(ctx, conn.id, s).catch((e) => console.error(`${conn.tag} 自動結束失敗：`, e.message));
  }, ORPHAN_MS);
}

async function awaitSession(ctx, conn) {
  const { id, dir, ws } = conn;
  const p = ctx.opening.get(id) || openSession(ctx, id, dir, ws).finally(() => ctx.opening.delete(id));
  ctx.opening.set(id, p);
  try {
    return await p;
  } catch (e) {
    console.error(`${conn.tag} 開啟失敗：`, e.message);
    return null;
  }
}

function rejectEnded(ws) {
  try {
    ws.send(JSON.stringify({ type: "error", message: "這堂課已經結束" }));
  } catch {}
  ws.close();
}

function connectionFor(ctx, ws, req) {
  const id = new URL(req.url, "http://x").searchParams.get("id");
  try {
    const dir = ctx.store.dirOf(id);
    return { id, dir, ws, tag: `[live] ${ctx.store.label(dir)}`, early: [], s: null };
  } catch {
    return null;
  }
}

async function onConnection(ctx, ws, req) {
  const conn = connectionFor(ctx, ws, req);
  if (!conn) return ws.close();
  ws.on("message", (data, isBinary) => {
    onMessage(ctx, conn, data, isBinary).catch((e) => console.error(conn.tag, e));
  });
  ws.on("close", () => armOrphanTimer(ctx, conn));
  conn.s = await awaitSession(ctx, conn);
  if (!conn.s) return rejectEnded(ws);
  if (conn.s.ws !== ws) rebind(conn.s, ws);
  for (const [data, isBinary] of conn.early.splice(0)) ws.emit("message", data, isBinary);
  if (ws.readyState !== ws.OPEN) armOrphanTimer(ctx, conn);
}

export function attachLiveSocket(server, { store, live, createSession }) {
  const wss = new WebSocketServer({
    server,
    path: "/live",
    verifyClient: ({ req }) => isSameOriginLocal(req.headers),
  });
  const ctx = { store, live, createSession, opening: new Map() };
  wss.on("connection", (ws, req) => onConnection(ctx, ws, req));
  return { closeSession: (id, s) => closeSession(ctx, id, s) };
}
