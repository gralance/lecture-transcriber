import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLlama } from "../lib/llama.js";

test("llama-server 執行檔不存在：ensure() 失敗而不是讓程序崩潰", async () => {
  const model = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "llama-")), "m.gguf");
  fs.writeFileSync(model, "");
  const prev = process.env.LLAMA_SERVER;
  process.env.LLAMA_SERVER = "/nonexistent/llama-server";
  const log = console.log, err = console.error; console.log = console.error = () => {};
  try {
    const llama = createLlama({ port: 1, model });
    await assert.rejects(llama.ensure(), /啟動失敗/);
    assert.equal(llama.running, false);
  } finally {
    console.log = log; console.error = err;
    if (prev === undefined) delete process.env.LLAMA_SERVER; else process.env.LLAMA_SERVER = prev;
  }
});
