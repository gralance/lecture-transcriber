import { WebSocketServer } from "ws";
import { RATE } from "./whisper-server.js";
import { isSameOriginLocal } from "./http-util.js";

const ORPHAN_MS = 90000;

export function attachLiveSocket(server, { store, live, createSession }) {
  const wss = new WebSocketServer({
    server,
    path: "/live",
    verifyClient: ({ req }) => isSameOriginLocal(req.headers),
  });
  const opening = new Map();
  const resumeMsg = (s) => ({ type: "resume", lines: s.lines, sec: s.samples / RATE });

  async function openSession(id, dir, ws) {
    const s = live.get(id);
    if (s?.closed) return null;
    if (s) {
      clearTimeout(s.orphan);
      s.ws = ws;
      s.send(resumeMsg(s));
      return s;
    }
    const meta = await store.readMeta(dir).catch(() => null);
    if (!meta || meta.status !== "recording") return null;
    const created = createSession(ws, dir);
    live.set(id, created);
    if (created.samples) created.send(resumeMsg(created));
    return created;
  }
  async function closeSession(id, s) {
    try {
      await s.close();
    } finally {
      if (live.get(id) === s) live.delete(id);
    }
  }

  wss.on("connection", async (ws, req) => {
    const id = new URL(req.url, "http://x").searchParams.get("id");
    let dir;
    try {
      dir = store.dirOf(id);
    } catch {
      return ws.close();
    }
    const tag = `[live] ${store.label(dir)}`;
    const early = [];
    let s = null;
    async function onMessage(data, isBinary) {
      if (!s) return void early.push([data, isBinary]);
      if (isBinary)
        return s.push(new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
      let m;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (m.type === "star") s.setStar(m.i, m.value);
      else if (m.type === "ping") s.send({ type: "pong" });
      else if (m.type === "stop") {
        try {
          await closeSession(id, s);
          s.send({ type: "stopped" });
        } catch (e) {
          console.error(`${tag} 結束失敗：`, e.message);
          s.send({ type: "error", message: "結束時發生錯誤：" + e.message });
        }
      }
    }
    ws.on("message", (data, isBinary) => {
      onMessage(data, isBinary).catch((e) => console.error(tag, e));
    });
    const armOrphanTimer = () => {
      if (!s || s.ws !== ws || s.closed) return;
      s.orphan = setTimeout(() => {
        console.log(`${tag} 斷線超過 ${ORPHAN_MS / 1000} 秒，自動結束`);
        closeSession(id, s).catch((e) => console.error(`${tag} 自動結束失敗：`, e.message));
      }, ORPHAN_MS);
    };
    ws.on("close", armOrphanTimer);

    const p = opening.get(id) || openSession(id, dir, ws).finally(() => opening.delete(id));
    opening.set(id, p);
    try {
      s = await p;
    } catch (e) {
      console.error(`${tag} 開啟失敗：`, e.message);
    }
    if (!s) {
      try {
        ws.send(JSON.stringify({ type: "error", message: "這堂課已經結束" }));
      } catch {}
      return ws.close();
    }
    if (s.ws !== ws) {
      clearTimeout(s.orphan);
      s.ws = ws;
      s.send(resumeMsg(s));
    }
    for (const [data, isBinary] of early.splice(0)) ws.emit("message", data, isBinary);
    if (ws.readyState !== ws.OPEN) armOrphanTimer();
  });
  return { closeSession };
}
