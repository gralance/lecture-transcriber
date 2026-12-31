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
const live = new Map();
const liveByDir = new Map();

const whisper = createWhisperServer({
  port: PORT + 1,
  model: WHISPER_MODEL,
  threads: +process.env.WHISPER_THREADS || 8,
  getLanguage: () => getConfig().language,
});
whisper.start();

const llama = createLlama({
  port: PORT + 2,
  model: () => path.resolve(DIR, "models", getConfig().localModel),
});
const translator = createTranslator({ getConfig, ensureLocal: () => llama.ensure() });
function syncLocalModel() {
  if (getConfig().provider === "local" && !process.env.TRANSLATE_MOCK)
    llama.ensure().catch((e) => console.error("[llama]", e.message));
  else llama.stop();
}

const refineQueue = createRefineQueue({
  store,
  isRecording: () => [...live.values()].some((s) => !s.closed),
  afterRefine: (dir) => zhJobs.translateMissing(dir),
});
const zhJobs = createTranslationJobs({
  translator,
  store,
  getConfig,
  liveSessionFor: (dir) => liveByDir.get(dir),
  isFrozen: refineQueue.isFrozen,
});

function createSession(ws, dir) {
  const s = new LiveSession(ws, dir, {
    store,
    whisper,
    translator,
    getConfig,
    queueTranslation: zhJobs.queueLine,
    isFrozen: refineQueue.isFrozen,
    onClosed: (session) => {
      if (liveByDir.get(dir) === session) liveByDir.delete(dir);
      if (getConfig().autoRefine) refineQueue.enqueue(dir, 8000);
    },
  });
  liveByDir.set(dir, s);
  return s;
}

let liveSocket;
const extTranslate = createExtTranslate({
  port: PORT + 3,
  modelPath: (file) => path.resolve(DIR, "models", file),
});
const availableModels = () =>
  LOCAL_MODELS.map((m) => m.file).filter(
    (f) => process.env.TRANSLATE_MOCK || fs.existsSync(path.resolve(DIR, "models", f)),
  );
const openaiApi = createOpenAiApi({
  engine: extTranslate.engine,
  availableModels,
  defaultModel: () =>
    availableModels().includes(getConfig().localModel)
      ? getConfig().localModel
      : availableModels()[0] || getConfig().localModel,
});
const handleApi = createRoutes({
  store,
  live,
  translator,
  zhJobs,
  refineQueue,
  whisper,
  publicDir: path.join(DIR, "public"),
  closeLive: (id, s) => liveSocket.closeSession(id, s),
  onConfigSaved: () => {
    syncLocalModel();
    translator.kick();
  },
});
const server = http.createServer((req, res) => openaiApi.handle(req, res) || handleApi(req, res));
liveSocket = attachLiveSocket(server, { store, live, createSession });

const stopChildren = () => {
  whisper.stop();
  llama.stop();
  extTranslate.stop();
  stopRefineChildren();
};
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(0));
process.on("exit", stopChildren);

server.listen(PORT, "127.0.0.1", () => {
  console.log(`課堂逐字稿：http://localhost:${PORT}   （檔案：${ROOT}）`);
  refineQueue.resumeAll();
  syncLocalModel();
});
