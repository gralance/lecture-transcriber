const words = (s) =>
  String(s || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

export function createLiveZh({
  translate,
  onText,
  minWords = 3,
  minGapMs = 700,
  maxWaitMs = 700,
  minTotalWords = 3,
  canRun = () => true,
  now = () => Date.now(),
  setTimer = (f, ms) => setTimeout(f, ms),
  clearTimer = (t) => clearTimeout(t),
} = {}) {
  let gen = 0,
    text = "",
    sentWords = 0,
    sentAt = -Infinity,
    changedAt = 0,
    inflight = false,
    timer = null,
    enabled = true,
    shown = "";
  const stats = { sent: 0, dropped: 0, shown: 0 };
  function schedule(ms) {
    if (timer === null)
      timer = setTimer(
        () => {
          timer = null;
          check();
        },
        Math.max(20, ms),
      );
  }
  function check() {
    if (!enabled || inflight) return;
    const n = words(text).length;
    if (n < minTotalWords || text === shown) return;
    const t = now(),
      gap = t - sentAt;
    const added = n - sentWords;
    if (gap < minGapMs) return schedule(minGapMs - gap);
    const waited = t - changedAt;
    if (Math.abs(added) < minWords && waited < maxWaitMs) return schedule(maxWaitMs - waited);
    if (!canRun()) return schedule(150);
    fire();
  }
  function fire() {
    const g = gen,
      en = text;
    inflight = true;
    sentAt = now();
    sentWords = words(en).length;
    stats.sent++;
    Promise.resolve()
      .then(() => translate(en))
      .then(
        (zh) => {
          if (g !== gen || !enabled || !zh) {
            stats.dropped++;
            return;
          }
          shown = en;
          stats.shown++;
          onText(zh, en);
        },
        () => {
          if (g !== gen) stats.dropped++;
        },
      )
      .finally(() => {
        inflight = false;
        check();
      });
  }
  return {
    update(t) {
      t = String(t || "").trim();
      if (t === text) return;
      if (text && !t.startsWith(words(text).slice(0, 2).join(" "))) {
        sentWords = 0;
      }
      text = t;
      changedAt = now();
      if (!t) {
        shown = "";
        return;
      }
      check();
    },
    reset() {
      gen++;
      text = "";
      shown = "";
      sentWords = 0;
      sentAt = -Infinity;
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
    },
    setEnabled(v) {
      enabled = !!v;
      if (!enabled) this.reset();
    },
    get inflight() {
      return inflight;
    },
    stats,
  };
}
