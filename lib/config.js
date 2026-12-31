// 設定檔：~/.config/lecture-transcriber/config.json（許可權 0600，不在 repo 裡）
// 環境變數 OPENAI_API_KEY / ANTHROPIC_API_KEY 也有效（設定檔裡的 key 優先）
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { normalizeBaseUrl, keyTail } from "./oa-client.js";

export const CONFIG_DIR = process.env.LT_CONFIG_DIR || path.join(os.homedir(), ".config", "lecture-transcriber");
const FILE = path.join(CONFIG_DIR, "config.json");
// 可選的本地翻譯模型（gguf 檔放在 models/）
export const LOCAL_MODELS = [
  { file: "Hunyuan-MT-7B.Q4_K_M.gguf", label: "Hunyuan-MT-7B（本地）" },
  { file: "HY-MT1.5-1.8B-Q8_0.gguf", label: "HY-MT1.5-1.8B（本地，較快）" },
];
export const DEFAULTS = { provider: "local", openaiModel: "gpt-6-luna", claudeModel: "claude-haiku-5-5", localModel: "HY-MT1.5-1.8B-Q8_0.gguf", openaiKey: "", anthropicKey: "", customBaseUrl: "", customModel: "", customKey: "", autoRefine: false, liveZh: true, language: "en", noiseSuppression: false, uiLang: "zh-Hant" }; // uiLang：介面語言 "zh-Hant" | "en"；language: "en"（只聽英文）| "auto"（自動多語言）

// 「從 FastTranslate 匯入 key」：只有使用者在設定頁按按鈕時才執行（不會自動讀取 Chrome 資料）。
// 只讀 Chrome 的 LevelDB 原始檔（不改動、不需額外套件）；找到的 key 存進本機設定檔（0600），絕不記錄或回傳給瀏覽器
const CHROME_DIR = process.env.LT_CHROME_DIR || path.join(os.homedir(), "Library", "Application Support", "Google", "Chrome");
const EXT_PATH = process.env.LT_FASTTRANSLATE_EXT || path.join(os.homedir(), "fast_translate", "extension");
export function findExtensionKey({ chromeDir = CHROME_DIR, extPath = EXT_PATH } = {}) {
  const want = path.resolve(extPath);
  let profiles = [];
  try { profiles = fs.readdirSync(chromeDir); } catch { return ""; }
  for (const prof of profiles) {
    const ids = new Set();
    for (const f of ["Preferences", "Secure Preferences"]) {
      try {
        const st = JSON.parse(fs.readFileSync(path.join(chromeDir, prof, f), "utf8"))?.extensions?.settings || {};
        for (const [id, v] of Object.entries(st)) if (v?.path && path.resolve(v.path) === want) ids.add(id);
      } catch {}
    }
    for (const id of ids) {
      const d = path.join(chromeDir, prof, "Local Extension Settings", id);
      let files = [];
      try { files = fs.readdirSync(d).filter((n) => /^\d+\.(log|ldb)$/.test(n)); } catch { continue; }
      // 最新的優先：.log（尚未壓實）在前，檔號大的在前
      files.sort((a, b) => (a.endsWith(".log") === b.endsWith(".log") ? parseInt(b) - parseInt(a) : a.endsWith(".log") ? -1 : 1));
      for (const n of files) {
        let raw; try { raw = fs.readFileSync(path.join(d, n)).toString("latin1"); } catch { continue; }
        const all = [...raw.matchAll(/openaiKey[\s\S]{0,16}?"(sk-[A-Za-z0-9_\-]{20,})"/g)];
        if (all.length) return all.at(-1)[1];
      }
    }
  }
  return "";
}
// 使用者觸發：把擴充套件裡的 OpenAI key 存進設定檔；回傳是否找到與末四碼
export function importExtensionKey(opts) {
  let key = "";
  try { key = findExtensionKey(opts); } catch (e) { console.warn("[config] import key failed:", e.message); }
  if (!key) return { ok: false };
  saveConfig({ openaiKey: key });
  return { ok: true, tail: key.slice(-4) };
}

export const MODELS_DIR = process.env.LT_MODELS_DIR || path.join(path.dirname(new URL(import.meta.url).pathname), "..", "models");
let cache = null;
export function getConfig() {
  if (!cache) { try { cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(FILE, "utf8")) }; } catch { cache = { ...DEFAULTS }; } }
  // 選了本地模型但 gguf 不在 → 暫時改用 OpenAI（設定檔不變，檔案放回去就恢復）
  const missing = cache.provider === "local" && !process.env.TRANSLATE_MOCK && !fs.existsSync(path.join(MODELS_DIR, cache.localModel));
  return {
    ...cache,
    ...(missing ? { provider: "openai", fallbackNote: `找不到本地模型 ${cache.localModel}，暫時改用 ${cache.openaiModel}` } : {}),
    openaiKey: cache.openaiKey || process.env.OPENAI_API_KEY || "",
    openaiKeySource: cache.openaiKey ? "config" : process.env.OPENAI_API_KEY ? "env" : "",
    anthropicKey: cache.anthropicKey || process.env.ANTHROPIC_API_KEY || "",
  };
}
export function saveConfig(patch) {
  getConfig();
  const next = { ...cache };
  for (const k of ["provider", "openaiModel", "claudeModel"]) if (typeof patch[k] === "string" && patch[k].trim()) next[k] = patch[k].trim();
  if (!["openai", "claude", "local", "custom"].includes(next.provider)) next.provider = "openai";
  if (typeof patch.localModel === "string" && LOCAL_MODELS.some((m) => m.file === patch.localModel)) next.localModel = patch.localModel;
  for (const k of ["openaiKey", "anthropicKey"]) if (typeof patch[k] === "string" && patch[k].trim()) next[k] = patch[k].trim();
  // 自訂 OpenAI 相容服務（provider "custom"）：網址只接受 http/https；key 可省略（本地服務通常不用）
  if (typeof patch.customBaseUrl === "string") next.customBaseUrl = normalizeBaseUrl(patch.customBaseUrl);
  if (typeof patch.customModel === "string") next.customModel = patch.customModel.trim().slice(0, 200);
  if (typeof patch.customKey === "string" && patch.customKey.trim()) next.customKey = patch.customKey.trim();
  if (patch.clearCustomKey) next.customKey = "";
  if (patch.clearOpenaiKey) next.openaiKey = "";
  if (patch.clearAnthropicKey) next.anthropicKey = "";
  if (typeof patch.autoRefine === "boolean") next.autoRefine = patch.autoRefine;
  if (patch.language === "en" || patch.language === "auto") next.language = patch.language;
  if (typeof patch.liveZh === "boolean") next.liveZh = patch.liveZh;
  if (typeof patch.noiseSuppression === "boolean") next.noiseSuppression = patch.noiseSuppression;
  if (patch.uiLang === "zh-Hant" || patch.uiLang === "en") next.uiLang = patch.uiLang;
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(next, null, 1), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
  fs.chmodSync(FILE, 0o600);
  cache = next;
  return getConfig();
}
// 給瀏覽器看的版本：絕不回傳 key 本身
export function publicConfig(c = getConfig()) {
  return {
    provider: c.provider, openaiModel: c.openaiModel, claudeModel: c.claudeModel, autoRefine: !!c.autoRefine, liveZh: c.liveZh !== false, language: c.language === "auto" ? "auto" : "en", noiseSuppression: !!c.noiseSuppression, uiLang: c.uiLang === "en" ? "en" : "zh-Hant", fallbackNote: c.fallbackNote || "",
    hasOpenaiKey: !!c.openaiKey, hasAnthropicKey: !!c.anthropicKey,
    customBaseUrl: c.customBaseUrl || "", customModel: c.customModel || "", hasCustomKey: !!c.customKey, customKeyTail: keyTail(c.customKey),
    customReady: !!(c.customBaseUrl && c.customModel),
    openaiKeySource: c.openaiKeySource, openaiKeyTail: c.openaiKeySource === "extension" ? c.openaiKey.slice(-4) : "",
    // available：gguf 檔是否在 models/（不在的選項會標示「未下載」且不能選）
    localModel: c.localModel, localModels: LOCAL_MODELS.map((m) => ({ ...m, available: fs.existsSync(path.join(MODELS_DIR, m.file)) })),
    model: c.provider === "claude" ? c.claudeModel : c.provider === "local" ? c.localModel : c.provider === "custom" ? c.customModel : c.openaiModel,
    hasKey: !!process.env.TRANSLATE_MOCK || c.provider === "local" || (c.provider === "custom" ? !!(c.customBaseUrl && c.customModel) : !!(c.provider === "claude" ? c.anthropicKey : c.openaiKey)),
    mock: !!process.env.TRANSLATE_MOCK,
  };
}
