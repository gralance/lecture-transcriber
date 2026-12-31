import test from "node:test";
import assert from "node:assert/strict";
import { createLiveZh } from "../lib/live-zh.js";

function rig(opts = {}) {
  let t = 0;
  const timers = [];
  const calls = [];
  const shown = [];
  const lz = createLiveZh({
    now: () => t,
    setTimer: (f, ms) => {
      const o = { f, at: t + ms };
      timers.push(o);
      return o;
    },
    clearTimer: (o) => {
      const k = timers.indexOf(o);
      if (k >= 0) timers.splice(k, 1);
    },
    translate: (en) => new Promise((res, rej) => calls.push({ en, res, rej })),
    onText: (zh, en) => shown.push([zh, en]),
    ...opts,
  });
  const advance = async (ms) => {
    t += ms;
    for (;;) {
      const k = timers.findIndex((o) => o.at <= t);
      if (k < 0) break;
      timers.splice(k, 1)[0].f();
    }
    await flush();
  };
  const flush = () => new Promise((r) => setImmediate(r));
  return { lz, calls, shown, advance, flush };
}

test("needs >= 3 words before first request", async () => {
  const { lz, calls, flush } = rig();
  lz.update("So today");
  await flush();
  assert.equal(calls.length, 0);
  lz.update("So today we");
  await flush();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].en, "So today we");
});

test("one in flight; next request after result, throttled by new words", async () => {
  const { lz, calls, shown, advance, flush } = rig({ minGapMs: 0, maxWaitMs: 700 });
  lz.update("So today we");
  await flush();
  lz.update("So today we will talk about");
  await flush();
  assert.equal(calls.length, 1, "no second request while one is in flight");
  calls[0].res("所以今天我們");
  await flush();
  assert.deepEqual(shown, [["所以今天我們", "So today we"]]);
  assert.equal(calls.length, 2, "pending newer text is sent right after");
  assert.equal(calls[1].en, "So today we will talk about");
  calls[1].res("所以今天我們要談");
  await flush();
  lz.update("So today we will talk about entropy");
  await flush();
  assert.equal(calls.length, 2, "1 new word: wait");
  await advance(700);
  assert.equal(calls.length, 3, "after maxWaitMs even 1 new word is sent");
});

test("minGapMs between requests (web edition: >=1 s and >=3 words)", async () => {
  const { lz, calls, advance, flush } = rig({ minGapMs: 1000, maxWaitMs: Infinity });
  lz.update("one two three");
  await flush();
  calls[0].res("一二三");
  await flush();
  lz.update("one two three four five six");
  await flush();
  assert.equal(calls.length, 1);
  await advance(999);
  assert.equal(calls.length, 1);
  await advance(1);
  assert.equal(calls.length, 2);
  calls[1].res("x");
  await flush();
  lz.update("one two three four five six seven");
  await advance(5000);
  assert.equal(calls.length, 2, "only 1 new word and no maxWait: never sent");
});

test("stale result after sentence finalizes is dropped", async () => {
  const { lz, calls, shown, flush } = rig();
  lz.update("This is a sentence");
  await flush();
  lz.reset();
  calls[0].res("這是一個句子");
  await flush();
  assert.deepEqual(shown, []);
  assert.equal(lz.stats.dropped, 1);
});

test("in-flight request from previous sentence still blocks a second concurrent one", async () => {
  const { lz, calls, shown, flush } = rig();
  lz.update("First sentence here");
  await flush();
  lz.reset();
  lz.update("Second one starts now");
  await flush();
  assert.equal(calls.length, 1);
  calls[0].res("舊");
  await flush();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].en, "Second one starts now");
  calls[1].res("新");
  await flush();
  assert.deepEqual(shown, [["新", "Second one starts now"]]);
});

test("canRun=false defers (final translations have priority); errors don't stop it", async () => {
  let busy = true;
  const { lz, calls, advance, flush } = rig({ canRun: () => !busy });
  lz.update("a b c d");
  await flush();
  assert.equal(calls.length, 0);
  busy = false;
  await advance(150);
  assert.equal(calls.length, 1);
  calls[0].rej(new Error("x"));
  await flush();
  lz.update("a b c d e f g");
  await advance(700);
  assert.equal(calls.length, 2);
});

test("disabled: nothing sent", async () => {
  const { lz, calls, flush } = rig();
  lz.setEnabled(false);
  lz.update("a b c d e");
  await flush();
  assert.equal(calls.length, 0);
});
