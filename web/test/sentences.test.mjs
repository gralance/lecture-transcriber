import test from "node:test";
import assert from "node:assert/strict";
import { splitSentences, Assembler } from "../js/sentences.js";

test("split basic", () => {
  const r = splitSentences("Hello there. How are you? I am fine");
  assert.deepEqual(
    r.map((x) => [x.text, x.complete]),
    [
      ["Hello there.", true],
      ["How are you?", true],
      ["I am fine", false],
    ],
  );
});
test("abbreviations and decimals", () => {
  const r = splitSentences("See e.g. Dr. Smith in the U.S. today. Pi is 3.14 roughly.");
  assert.deepEqual(
    r.map((x) => x.text),
    ["See e.g. Dr. Smith in the U.S. today.", "Pi is 3.14 roughly."],
  );
});
test("assembler holds fragment then joins", () => {
  const a = new Assembler();
  assert.deepEqual(a.push("So today we will talk", 0, 2), []);
  assert.equal(a.pending, "So today we will talk");
  const out = a.push("about entropy. Next,", 2, 4);
  assert.equal(out.length, 1);
  assert.equal(out[0].en, "So today we will talk about entropy.");
  assert.equal(out[0].start, 0);
  assert.ok(out[0].end > 2 && out[0].end <= 4);
  assert.equal(a.pending, "Next,");
  const f = a.flush(5);
  assert.deepEqual(
    f.map((x) => x.en),
    ["Next,"],
  );
  assert.equal(a.pending, "");
});
test("assembler flush option and long fragments", () => {
  const a = new Assembler({ maxChars: 20 });
  assert.equal(a.push("this is a very long run on without punctuation", 0, 3).length, 1);
  const b = new Assembler();
  assert.equal(b.push("no stop", 0, 1, { flush: true }).length, 1);
  assert.deepEqual(b.flush(2), []);
});
test("timestamps proportional and monotonic", () => {
  const a = new Assembler();
  const out = a.push("One two three. Four five six.", 10, 20);
  assert.equal(out[0].start, 10);
  assert.equal(out[1].end, 20);
  assert.ok(out[0].end <= out[1].start + 0.5);
});

import { Vad } from "../js/vad.js";
test("vad commits after speech then silence, clears pure silence, signals idle", () => {
  const v = new Vad();
  const run = (rms, ms) => {
    const r = [];
    for (let t = 0; t < ms; t += 50) {
      const x = v.feed(rms, 50);
      if (x) r.push(x);
    }
    return r;
  };
  run(0.002, 500);
  assert.deepEqual(run(0.1, 1000), []);
  assert.deepEqual(run(0.002, 600), ["commit"]);
  const r = run(0.002, 2500);
  assert.ok(r.includes("idle") && r.includes("clear"));
  assert.deepEqual(run(0.1, 15100).filter((x) => x === "commit").length, 1);
});
test("Chinese sentence punctuation splits without spaces", () => {
  const r = splitSentences("我們今天談熵。這很重要！還有");
  assert.deepEqual(
    r.map((x) => [x.text, x.complete]),
    [
      ["我們今天談熵。", true],
      ["這很重要！", true],
      ["還有", false],
    ],
  );
});
