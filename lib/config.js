import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { normalizeBaseUrl, keyTail } from "./oa-client.js";

export const CONFIG_DIR =
  process.env.LT_CONFIG_DIR || path.join(os.homedir(), ".config", "lecture-transcriber");
const FILE = path.join(CONFIG_DIR, "config.json");
export const LOCAL_MODELS = [
  { file: "Hunyuan-MT-7B.Q4_K_M.gguf", label: "Hunyuan-MT-7B（本地）" },
  { file: "HY-MT1.5-1.8B-Q8_0.gguf", label: "HY-MT1.5-1.8B（本地，較快）" },
];
export const DEFAULTS = {
  provider: "local",
  openaiModel: "gpt-6-luna",
  claudeModel: "claude-haiku-5-5",
  localModel: "HY-MT1.5-1.8B-Q8_0.gguf",
  openaiKey: "",
  anthropicKey: "",
  customBaseUrl: "",
  customModel: "",
  customKey: "",
  autoRefine: false,
  liveZh: true,
  language: "en",
  noiseSuppression: false,
  uiLang: "zh-Hant",
};

const CHROME_DIR =
  process.env.LT_CHROME_DIR || path.join(os.homedir(), "Library", "Application Support", "Google", "Chrome");
const EXT_PATH = process.env.LT_FASTTRANSLATE_EXT || path.join(os.homedir(), "fast_translate", "extension");
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const listDir = (dir) => {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
};
const readLatin1 = (file) => {
  try {
    return fs.readFileSync(file).toString("latin1");
  } catch {
    return "";
  }
};

export function extensionIdsFor(prefs, want) {
  const settings = prefs?.extensions?.settings || {};
  return Object.entries(settings)
    .filter(([, v]) => v?.path && path.resolve(v.path) === want)
    .map(([id]) => id);
}

export function sortLevelDbFiles(names) {
  const isLog = (n) => n.endsWith(".log");
  return names
    .filter((n) => /^\d+\.(log|ldb)$/.test(n))
    .sort((a, b) => (isLog(a) === isLog(b) ? parseInt(b) - parseInt(a) : isLog(a) ? -1 : 1));
}

export function lastOpenaiKeyIn(raw) {
  const all = [...raw.matchAll(/openaiKey[\s\S]{0,16}?"(sk-[A-Za-z0-9_-]{20,})"/g)];
  return all.length ? all.at(-1)[1] : "";
}

function profileExtensionIds(chromeDir, prof, want) {
  const ids = ["Preferences", "Secure Preferences"].flatMap((f) =>
    extensionIdsFor(readJson(path.join(chromeDir, prof, f)), want),
  );
  return [...new Set(ids)];
}

function keyInExtensionStorage(dir) {
  for (const n of sortLevelDbFiles(listDir(dir))) {
    const key = lastOpenaiKeyIn(readLatin1(path.join(dir, n)));
    if (key) return key;
  }
  return "";
}

export function findExtensionKey({ chromeDir = CHROME_DIR, extPath = EXT_PATH } = {}) {
  const want = path.resolve(extPath);
  for (const prof of listDir(chromeDir)) {
    for (const id of profileExtensionIds(chromeDir, prof, want)) {
      const key = keyInExtensionStorage(path.join(chromeDir, prof, "Local Extension Settings", id));
      if (key) return key;
    }
  }
  return "";
}
export function importExtensionKey(opts) {
  let key = "";
  try {
    key = findExtensionKey(opts);
  } catch (e) {
    console.warn("[config] import key failed:", e.message);
  }
  if (!key) return { ok: false };
  saveConfig({ openaiKey: key });
  return { ok: true, tail: key.slice(-4) };
}

export const MODELS_DIR =
  process.env.LT_MODELS_DIR || path.join(path.dirname(new URL(import.meta.url).pathname), "..", "models");
let cache = null;
export function getConfig() {
  if (!cache) {
    try {
      cache = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(FILE, "utf8")) };
    } catch {
      cache = { ...DEFAULTS };
    }
  }
  const missing =
    cache.provider === "local" &&
    !process.env.TRANSLATE_MOCK &&
    !fs.existsSync(path.join(MODELS_DIR, cache.localModel));
  return {
    ...cache,
    ...(missing
      ? {
          provider: "openai",
          fallbackNote: `找不到本地模型 ${cache.localModel}，暫時改用 ${cache.openaiModel}`,
        }
      : {}),
    openaiKey: cache.openaiKey || process.env.OPENAI_API_KEY || "",
    openaiKeySource: cache.openaiKey ? "config" : process.env.OPENAI_API_KEY ? "env" : "",
    anthropicKey: cache.anthropicKey || process.env.ANTHROPIC_API_KEY || "",
  };
}
const trimmed = (v) => (typeof v === "string" ? v.trim() : "");
const pick = (cond, value) => (cond ? value : undefined);

function mergeStrings(next, patch) {
  for (const k of ["provider", "openaiModel", "claudeModel", "openaiKey", "anthropicKey"])
    if (trimmed(patch[k])) next[k] = trimmed(patch[k]);
  if (!["openai", "claude", "local", "custom"].includes(next.provider)) next.provider = "openai";
  if (LOCAL_MODELS.some((m) => m.file === patch.localModel)) next.localModel = patch.localModel;
}

function mergeCustom(next, patch) {
  if (typeof patch.customBaseUrl === "string") next.customBaseUrl = normalizeBaseUrl(patch.customBaseUrl);
  if (typeof patch.customModel === "string") next.customModel = patch.customModel.trim().slice(0, 200);
  if (trimmed(patch.customKey)) next.customKey = trimmed(patch.customKey);
  if (patch.clearCustomKey) next.customKey = "";
  if (patch.clearOpenaiKey) next.openaiKey = "";
  if (patch.clearAnthropicKey) next.anthropicKey = "";
}

function mergeOptions(next, patch) {
  const options = {
    autoRefine: pick(typeof patch.autoRefine === "boolean", patch.autoRefine),
    language: pick(["en", "auto"].includes(patch.language), patch.language),
    liveZh: pick(typeof patch.liveZh === "boolean", patch.liveZh),
    noiseSuppression: pick(typeof patch.noiseSuppression === "boolean", patch.noiseSuppression),
    uiLang: pick(["zh-Hant", "en"].includes(patch.uiLang), patch.uiLang),
  };
  for (const [k, v] of Object.entries(options)) if (v !== undefined) next[k] = v;
}

export function mergeConfigPatch(cur, patch) {
  const next = { ...cur };
  mergeStrings(next, patch);
  mergeCustom(next, patch);
  mergeOptions(next, patch);
  return next;
}

function writeConfigFile(next) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(FILE + ".tmp", JSON.stringify(next, null, 1), { mode: 0o600 });
  fs.renameSync(FILE + ".tmp", FILE);
  fs.chmodSync(FILE, 0o600);
}

export function saveConfig(patch) {
  getConfig();
  const next = mergeConfigPatch(cache, patch);
  writeConfigFile(next);
  cache = next;
  return getConfig();
}

const MODEL_FIELD = { claude: "claudeModel", local: "localModel", custom: "customModel" };
export const activeModel = (c) => c[MODEL_FIELD[c.provider] || "openaiModel"];

export function hasProviderKey(c, mock = !!process.env.TRANSLATE_MOCK) {
  if (mock || c.provider === "local") return true;
  if (c.provider === "custom") return !!(c.customBaseUrl && c.customModel);
  return !!(c.provider === "claude" ? c.anthropicKey : c.openaiKey);
}

function customFields(c) {
  return {
    customBaseUrl: c.customBaseUrl || "",
    customModel: c.customModel || "",
    hasCustomKey: !!c.customKey,
    customKeyTail: keyTail(c.customKey),
    customReady: !!(c.customBaseUrl && c.customModel),
  };
}

function optionFields(c) {
  return {
    autoRefine: !!c.autoRefine,
    liveZh: c.liveZh !== false,
    language: c.language === "auto" ? "auto" : "en",
    noiseSuppression: !!c.noiseSuppression,
    uiLang: c.uiLang === "en" ? "en" : "zh-Hant",
    fallbackNote: c.fallbackNote || "",
  };
}

export function publicConfig(c = getConfig()) {
  return {
    provider: c.provider,
    openaiModel: c.openaiModel,
    claudeModel: c.claudeModel,
    ...optionFields(c),
    hasOpenaiKey: !!c.openaiKey,
    hasAnthropicKey: !!c.anthropicKey,
    ...customFields(c),
    openaiKeySource: c.openaiKeySource,
    openaiKeyTail: c.openaiKeySource === "extension" ? c.openaiKey.slice(-4) : "",
    localModel: c.localModel,
    localModels: LOCAL_MODELS.map((m) => ({ ...m, available: fs.existsSync(path.join(MODELS_DIR, m.file)) })),
    model: activeModel(c),
    hasKey: hasProviderKey(c),
    mock: !!process.env.TRANSLATE_MOCK,
  };
}
