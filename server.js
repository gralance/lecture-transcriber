// 課堂逐字稿：本地伺服器（個人版）
// - 託管網頁（public/），HTTP API 見 lib/routes.js
// - whisper.cpp 的 whisper-server（PORT+1，模型常駐 GPU）：lib/whisper-server.js
// - WebSocket /live：接收瀏覽器 16kHz PCM，邊聽邊轉（LocalAgreement）：lib/live-socket.js、lib/live-session.js
// - OpenAI 相容 API /v1/models、/v1/chat/completions（本地 HY-MT，PORT+3）：lib/openai-api.js
// - 中文翻譯（與轉寫並行）：lib/translate.js、lib/translation-jobs.js；本地模型 llama-server（PORT+2）：lib/llama.js
// - 檔案存於 ~/Lectures/<課程>/<日期 名稱>/：lib/session-store.js
// log 標籤：[whisper] [llama] [live] [zh] [refine] [api]，後面接「課程/課堂」方便追查
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { getConfig, LOCAL_MODELS } from "./lib/config.js";
import { createTranslator } from "./lib/translate.js";
import { createLlama } from "./lib/llama.js";
import { createSessionStore } from "./lib/session-store.js";
import { createWhisperServer } from "./lib/whisper-server.js";
import { LiveSession } from "./lib/live-session.js";
import { createTranslationJobs } from "./lib/translation-jobs.js";
import { createRefineQueue } from "./lib/refine-queue.js";
import { attachLiveSocket } from "./lib/live-socket.js";
import { createRoutes } from "./lib/routes.js";
import { createExtTranslate } from "./lib/ext-translate.js";
import { createOpenAiApi } from "./lib/openai-api.js";
import { killRunningChildren as stopRefineChildren } from "./lib/refine.js";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = +process.env.PORT || 5317;
const ROOT = process.env.LECTURES_DIR || path.join(os.homedir(), "Lectures");
const WHISPER_MODEL = process.env.WHISPER_MODEL || path.join(DIR, "models", "ggml-large-v3-turbo.bin");

const store = createSessionStore(ROOT);
const live = new Map();          // id -> LiveSession（斷線重連時沿用）
const liveByDir = new Map();     // dir -> LiveSession（錄音中，給翻譯工作寫回用）

// ---------- 轉寫 ----------
const whisper = createWhisperServer({
  port: PORT + 1, model: WHISPER_MODEL, threads: +process.env.WHISPER_THREADS || 8,
  getLanguage: () => getConfig().language,
});
whisper.start();

// ---------- 翻譯 ----------
const llama = createLlama({ port: PORT + 2, model: () => path.resolve(DIR, "models", getConfig().localModel) });
const translator = createTranslator({ getConfig, ensureLocal: () => llama.ensure() });
/** 本地模型只在選用時執行；切走就關掉（釋放約 5 GB 記憶體） */
function syncLocalModel() {
  if (getConfig().provider === "local" && !process.env.TRANSLATE_MOCK) llama.ensure().catch((e) => console.error("[llama]", e.message));
  else llama.stop();
}

// ---------- 精修與翻譯工作（互相引用，用函式延後取值） ----------
const refineQueue = createRefineQueue({
  store,
  isRecording: () => [...live.values()].some((s) => !s.closed),
  afterRefine: (dir) => zhJobs.translateMissing(dir),
});
const zhJobs = createTranslationJobs({
  translator, store, getConfig,
  liveSessionFor: (dir) => liveByDir.get(dir),
  isFrozen: refineQueue.isFrozen,
});

function createSession(ws, dir) {
  const s = new LiveSession(ws, dir, {
    store, whisper, translator, getConfig,
    queueTranslation: zhJobs.queueLine,
    isFrozen: refineQueue.isFrozen,
    onClosed: (session) => {
      if (liveByDir.get(dir) === session) liveByDir.delete(dir); // 之後的譯文直接寫檔
      // 精修預設關閉（設定 autoRefine: true 才會在下課後自動排入）
      if (getConfig().autoRefine) refineQueue.enqueue(dir, 8000);
    },
  });
  liveByDir.set(dir, s);
  return s;
}

// ---------- 伺服器 ----------
let liveSocket;
// FastTranslate 擴充功能的本地翻譯（POST /api/ext/translate；另一個 llama-server 在 PORT+3）
const extTranslate = createExtTranslate({
  port: PORT + 3,
  modelPath: (file) => path.resolve(DIR, "models", file),
});
// OpenAI 相容 API（GET /v1/models、POST /v1/chat/completions）：與 /api/ext/translate 共用同一個引擎
const availableModels = () => LOCAL_MODELS.map((m) => m.file).filter((f) => process.env.TRANSLATE_MOCK || fs.existsSync(path.resolve(DIR, "models", f)));
const openaiApi = createOpenAiApi({
  engine: extTranslate.engine, availableModels,
  defaultModel: () => (availableModels().includes(getConfig().localModel) ? getConfig().localModel : availableModels()[0] || getConfig().localModel),
});
const handleApi = createRoutes({
  store, live, translator, zhJobs, refineQueue, whisper,
  publicDir: path.join(DIR, "public"),
  closeLive: (id, s) => liveSocket.closeSession(id, s),
  onConfigSaved: () => { syncLocalModel(); translator.kick(); },
});
// 【暫時停用】舊接口 POST /api/ext/translate：只留 OpenAI 相容的 /v1，確認新接口後再決定是否移除
// const server = http.createServer((req, res) => extTranslate.handle(req, res) || openaiApi.handle(req, res) || handleApi(req, res));
const server = http.createServer((req, res) => openaiApi.handle(req, res) || handleApi(req, res));
liveSocket = attachLiveSocket(server, { store, live, createSession });

// ---------- 結束：一併關掉 whisper-server / llama-server ----------
const stopChildren = () => { whisper.stop(); llama.stop(); extTranslate.stop(); stopRefineChildren(); };
// 收到訊號時 Node 預設直接結束、不發 exit 事件 → 子行程變孤兒（關掉終端機會送 SIGHUP）
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(0));
process.on("exit", stopChildren);

server.listen(PORT, "127.0.0.1", () => {
  console.log(`課堂逐字稿：http://localhost:${PORT}   （檔案：${ROOT}）`);
  refineQueue.resumeAll();
  syncLocalModel();
});
