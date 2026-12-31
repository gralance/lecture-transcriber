export function setLineZh(line, en, zh) {
  if (!line || line.en !== en) return false;
  line.zh = zh;
  delete line.needsTranslate;
  return true;
}

export const contextFor = (lines, i) => lines.slice(Math.max(0, i - 2), i).map((x) => x?.en);

export const needsZh = (l) => !!l.en && (!l.zh || !!l.needsTranslate);

const keyPrefix = (J, dir) => J.store.label(dir) + "#";

async function applyTranslation(J, dir, i, en, zh, ms) {
  const s = J.liveSessionFor(dir);
  if (s) {
    if (setLineZh(s.lines[i], en, zh))
      s.send({ type: "zh", i, text: zh, ms, provider: J.getConfig().provider });
    if (!s.closed) return s.saveSoon();
  }
  if (J.isFrozen(dir)) return;
  await J.store.updateTranscript(dir, (t) => (setLineZh(t.lines?.[i], en, zh) ? undefined : false));
  J.store.writeExportsSoon(dir);
}

function sendPartial(J, dir, i, en, text) {
  const s = J.liveSessionFor(dir),
    l = s?.lines[i];
  if (l && l.en === en && !l.zh && J.getConfig().liveZh !== false) s.send({ type: "zh-partial", i, text });
}

function queueLine(J, dir, lines, line) {
  if (line.lang === "zh") return false;
  return J.translator.enqueue({
    key: keyPrefix(J, dir) + line.i,
    en: line.en,
    ctx: contextFor(lines, line.i),
    onPartial: (t) => sendPartial(J, dir, line.i, line.en, t),
    onDone: (zh, ms) => applyTranslation(J, dir, line.i, line.en, zh, ms),
  });
}

async function translateMissing(J, dir) {
  const t = await J.store.readTranscript(dir);
  let n = 0;
  for (const l of t.lines || []) if (needsZh(l) && queueLine(J, dir, t.lines, l)) n++;
  return n;
}

async function waitIdle(J, dir, timeoutMs = 60000) {
  for (const t0 = Date.now(); J.translator.pending(keyPrefix(J, dir)) && Date.now() - t0 < timeoutMs;)
    await new Promise((r) => setTimeout(r, 100));
  await J.store.withFile(dir, async () => {});
}

export function createTranslationJobs(deps) {
  const J = { ...deps };
  return {
    queueLine: (dir, lines, line) => queueLine(J, dir, lines, line),
    translateMissing: (dir) => translateMissing(J, dir),
    pending: (dir) => J.translator.pending(keyPrefix(J, dir)),
    waitIdle: (dir, timeoutMs) => waitIdle(J, dir, timeoutMs),
  };
}
