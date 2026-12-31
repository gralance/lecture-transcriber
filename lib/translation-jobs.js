export function createTranslationJobs({ translator, store, getConfig, liveSessionFor, isFrozen }) {
  const keyPrefix = (dir) => store.label(dir) + "#";

  async function applyTranslation(dir, i, en, zh, ms) {
    const s = liveSessionFor(dir);
    if (s) {
      const l = s.lines[i];
      if (l && l.en === en) {
        l.zh = zh;
        delete l.needsTranslate;
        s.send({ type: "zh", i, text: zh, ms, provider: getConfig().provider });
      }
      if (!s.closed) return s.saveSoon();
    }
    if (isFrozen(dir)) return;
    await store.updateTranscript(dir, (t) => {
      const l = t.lines?.[i];
      if (!l || l.en !== en) return false;
      l.zh = zh;
      delete l.needsTranslate;
    });
    store.writeExportsSoon(dir);
  }
  function sendPartial(dir, i, en, text) {
    const s = liveSessionFor(dir),
      l = s?.lines[i];
    if (l && l.en === en && !l.zh && getConfig().liveZh !== false) s.send({ type: "zh-partial", i, text });
  }
  function queueLine(dir, lines, line) {
    if (line.lang === "zh") return false;
    const ctx = lines.slice(Math.max(0, line.i - 2), line.i).map((x) => x?.en);
    return translator.enqueue({
      key: keyPrefix(dir) + line.i,
      en: line.en,
      ctx,
      onPartial: (t) => sendPartial(dir, line.i, line.en, t),
      onDone: (zh, ms) => applyTranslation(dir, line.i, line.en, zh, ms),
    });
  }
  async function translateMissing(dir) {
    const t = await store.readTranscript(dir);
    let n = 0;
    for (const l of t.lines || []) if (l.en && (!l.zh || l.needsTranslate) && queueLine(dir, t.lines, l)) n++;
    return n;
  }
  const pending = (dir) => translator.pending(keyPrefix(dir));
  async function waitIdle(dir, timeoutMs = 60000) {
    for (const t0 = Date.now(); pending(dir) && Date.now() - t0 < timeoutMs;)
      await new Promise((r) => setTimeout(r, 100));
    await store.withFile(dir, async () => {});
  }
  return { queueLine, translateMissing, pending, waitIdle };
}
