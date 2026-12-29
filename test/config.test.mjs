// 從假的 Chrome 設定資料夾讀取 FastTranslate 擴充套件的 key（不碰真實 Chrome）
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
  fs.writeFileSync(path.join(prof, "Secure Preferences"), JSON.stringify({ extensions: { settings: { abcdef: { path: ext }, other: { path: "/y" } } } }));
  const rec = (k) => Buffer.concat([Buffer.from([1, 0, 9]), Buffer.from("openaiKey"), Buffer.from([0x1a]), Buffer.from(JSON.stringify(k))]);
  fs.writeFileSync(path.join(d, "000005.ldb"), rec("sk-OLDOLDOLDOLDOLDOLDOLDOLD1111"));
  fs.writeFileSync(path.join(d, "000007.log"), Buffer.concat([rec("sk-MIDMIDMIDMIDMIDMIDMIDMI2222"), rec("sk-NEWNEWNEWNEWNEWNEWNEWNE3333")]));
  assert.equal(findExtensionKey({ chromeDir: root, extPath: ext }).slice(-4), "3333");
  fs.rmSync(path.join(d, "000007.log"));
  assert.equal(findExtensionKey({ chromeDir: root, extPath: ext }).slice(-4), "1111");
  assert.equal(findExtensionKey({ chromeDir: root, extPath: "/nope" }), "");
  assert.equal(findExtensionKey({ chromeDir: path.join(root, "missing"), extPath: ext }), "");
  fs.rmSync(root, { recursive: true });
});
