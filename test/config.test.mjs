import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findExtensionKey } from "../lib/config.js";

test("從 LevelDB 找出 FastTranslate 的 openaiKey（最新的優先）", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chr-"));
  const ext = "/x/fast_translate/extension";
  const prof = path.join(root, "Profile 1");
  const d = path.join(prof, "Local Extension Settings", "abcdef");
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(
    path.join(prof, "Secure Preferences"),
    JSON.stringify({ extensions: { settings: { abcdef: { path: ext }, other: { path: "/y" } } } }),
  );
  const rec = (k) =>
    Buffer.concat([
      Buffer.from([1, 0, 9]),
      Buffer.from("openaiKey"),
      Buffer.from([0x1a]),
      Buffer.from(JSON.stringify(k)),
    ]);
  fs.writeFileSync(path.join(d, "000005.ldb"), rec("sk-OLDOLDOLDOLDOLDOLDOLDOLD1111"));
  fs.writeFileSync(
    path.join(d, "000007.log"),
    Buffer.concat([rec("sk-MIDMIDMIDMIDMIDMIDMIDMI2222"), rec("sk-NEWNEWNEWNEWNEWNEWNEWNE3333")]),
  );
  assert.equal(findExtensionKey({ chromeDir: root, extPath: ext }).slice(-4), "3333");
  fs.rmSync(path.join(d, "000007.log"));
  assert.equal(findExtensionKey({ chromeDir: root, extPath: ext }).slice(-4), "1111");
  assert.equal(findExtensionKey({ chromeDir: root, extPath: "/nope" }), "");
  assert.equal(findExtensionKey({ chromeDir: path.join(root, "missing"), extPath: ext }), "");
  fs.rmSync(root, { recursive: true });
});

test("設定 round-trip：切換本地模型（7B / 1.8B）、雲端模型，publicConfig 回傳 localModels 與是否已下載，絕不回傳 key", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lt-cfg-"));
  const models = fs.mkdtempSync(path.join(os.tmpdir(), "lt-models-"));
  fs.writeFileSync(path.join(models, "Hunyuan-MT-7B.Q4_K_M.gguf"), "");
  process.env.LT_CONFIG_DIR = dir;
  process.env.LT_MODELS_DIR = models;
  const cfg = await import(`../lib/config.js?roundtrip=${Date.now()}`);
  let pub = cfg.publicConfig(
    cfg.saveConfig({
      provider: "local",
      localModel: "Hunyuan-MT-7B.Q4_K_M.gguf",
      openaiKey: "sk-test-secret-1234567890",
    }),
  );
  assert.equal(pub.provider, "local");
  assert.equal(pub.localModel, "Hunyuan-MT-7B.Q4_K_M.gguf");
  assert.deepEqual(
    pub.localModels.map((m) => [m.file, m.available]),
    [
      ["Hunyuan-MT-7B.Q4_K_M.gguf", true],
      ["HY-MT1.5-1.8B-Q8_0.gguf", false],
    ],
  );
  assert.ok(!JSON.stringify(pub).includes("sk-test-secret"));
  pub = cfg.publicConfig(
    cfg.saveConfig({ localModel: "not-a-model.gguf", provider: "openai", openaiModel: "gpt-5-mini" }),
  );
  assert.equal(pub.localModel, "Hunyuan-MT-7B.Q4_K_M.gguf", "不在清單裡的本地模型不接受");
  assert.equal(pub.model, "gpt-5-mini");
  assert.equal(pub.noiseSuppression, false, "瀏覽器降噪預設關閉");
  assert.equal(cfg.publicConfig(cfg.saveConfig({ noiseSuppression: true })).noiseSuppression, true);
  delete process.env.LT_CONFIG_DIR;
  delete process.env.LT_MODELS_DIR;
  fs.rmSync(dir, { recursive: true });
  fs.rmSync(models, { recursive: true });
});
