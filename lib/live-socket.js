// WebSocket /live?id=<課堂 id>：瀏覽器送 16 kHz PCM（binary）與 {type: star|stop|ping}
// 斷線重連時沿用同一個 LiveSession；斷線 90 秒沒重連就自動結束、存檔
import { WebSocketServer } from "ws";
import { RATE } from "./whisper-server.js";
import { isSameOriginLocal } from "./http-util.js";

const ORPHAN_MS = 90000;

/** live: Map<id, LiveSession>；createSession(ws, dir) → LiveSession */
export function attachLiveSocket(server, { store, live, createSession }) {
  const wss = new WebSocketServer({
    server, path: "/live",
    // 其他網站的頁面也能連 ws://localhost（WebSocket 不受同源政策限制），會讀到逐字稿：只接受本機頁面
    verifyClient: ({ req }) => isSameOriginLocal(req.headers),
  });
  const opening = new Map(); // id -> Promise<LiveSession|null>（同一堂課同時兩個連線時，只建立一個 session）
  const resumeMsg = (s) => ({ type: "resume", lines: s.lines, sec: s.samples / RATE });

  async function openSession(id, dir, ws) {
    const s = live.get(id);
    if (s?.closed) return null; // 正在收尾：不要再開一個新的 session 搶同一個資料夾
    if (s) { clearTimeout(s.orphan); s.ws = ws; s.send(resumeMsg(s)); return s; }
    const meta = await store.readMeta(dir).catch(() => null);
    if (!meta || meta.status !== "recording") return null;
    const created = createSession(ws, dir);
    live.set(id, created);
    if (created.samples) created.send(resumeMsg(created));
    return created;
  }
  async function closeSession(id, s) {
    try { await s.close(); } finally { if (live.get(id) === s) live.delete(id); }
  }

  wss.on("connection", async (ws, req) => {
    const id = new URL(req.url, "http://x").searchParams.get("id");
    let dir; try { dir = store.dirOf(id); } catch { return ws.close(); }
    const tag = `[live] ${store.label(dir)}`;
    // 先掛上監聽：session 建好前收到的音訊先暫存，不要丟掉
    const early = [];
    let s = null;
    async function onMessage(data, isBinary) {
      if (!s) return void early.push([data, isBinary]);
      if (isBinary) return s.push(new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)));
      let m; try { m = JSON.parse(String(data)); } catch { return; }
      if (m.type === "star") s.setStar(m.i, m.value);
      else if (m.type === "ping") s.send({ type: "pong" });
      else if (m.type === "stop") {
        try { await closeSession(id, s); s.send({ type: "stopped" }); }
        catch (e) { console.error(`${tag} 結束失敗：`, e.message); s.send({ type: "error", message: "結束時發生錯誤：" + e.message }); }
      }
    }
    ws.on("message", (data, isBinary) => { onMessage(data, isBinary).catch((e) => console.error(tag, e)); });
    const armOrphanTimer = () => {
      if (!s || s.ws !== ws || s.closed) return;
      s.orphan = setTimeout(() => { console.log(`${tag} 斷線超過 ${ORPHAN_MS / 1000} 秒，自動結束`); closeSession(id, s).catch((e) => console.error(`${tag} 自動結束失敗：`, e.message)); }, ORPHAN_MS);
    };
    ws.on("close", armOrphanTimer);

    const p = opening.get(id) || openSession(id, dir, ws).finally(() => opening.delete(id));
    opening.set(id, p);
    try { s = await p; } catch (e) { console.error(`${tag} 開啟失敗：`, e.message); }
    if (!s) { try { ws.send(JSON.stringify({ type: "error", message: "這堂課已經結束" })); } catch {} return ws.close(); }
    if (s.ws !== ws) { clearTimeout(s.orphan); s.ws = ws; s.send(resumeMsg(s)); }
    for (const [data, isBinary] of early.splice(0)) ws.emit("message", data, isBinary);
    if (ws.readyState !== ws.OPEN) armOrphanTimer(); // 等待期間就斷線了：照樣倒數自動結束
  });
  return { closeSession };
}
