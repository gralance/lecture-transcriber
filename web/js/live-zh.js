const words = (s) =>
  String(s || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

export function decide(st, opt, t) {
  const n = words(st.text).length;
  if (n < opt.minTotalWords || st.text === st.shown) return { action: "idle" };
  const gap = t - st.sentAt;
  if (gap < opt.minGapMs) return { action: "wait", ms: opt.minGapMs - gap };
  const waited = t - st.changedAt;
  const added = n - st.sentWords;
  if (Math.abs(added) < opt.minWords && waited < opt.maxWaitMs)
    return { action: "wait", ms: opt.maxWaitMs - waited };
  return { action: "fire" };
}

export const isContinuation = (prev, next) => !prev || next.startsWith(words(prev).slice(0, 2).join(" "));

const DEFAULTS = {
  minWords: 3,
  minGapMs: 700,
  maxWaitMs: 700,
  minTotalWords: 3,
  canRun: () => true,
  now: () => Date.now(),
  setTimer: (f, ms) => setTimeout(f, ms),
  clearTimer: (t) => clearTimeout(t),
};

const freshState = () => ({
  gen: 0,
  text: "",
  sentWords: 0,
  sentAt: -Infinity,
  changedAt: 0,
  inflight: false,
  timer: null,
  enabled: true,
  shown: "",
});

function schedule(z, ms) {
  if (z.st.timer !== null) return;
  z.st.timer = z.opt.setTimer(
    () => {
      z.st.timer = null;
      check(z);
    },
    Math.max(20, ms),
  );
}

function check(z) {
  const { st, opt } = z;
  if (!st.enabled || st.inflight) return;
  const d = decide(st, opt, opt.now());
  if (d.action === "wait") return schedule(z, d.ms);
  if (d.action !== "fire") return;
  if (!opt.canRun()) return schedule(z, 150);
  fire(z);
}

function onResult(z, g, en, zh) {
  const { st, stats } = z;
  if (g !== st.gen || !st.enabled || !zh) {
    stats.dropped++;
    return;
  }
  st.shown = en;
  stats.shown++;
  z.opt.onText(zh, en);
}

function fire(z) {
  const { st, opt, stats } = z;
  const g = st.gen,
    en = st.text;
  st.inflight = true;
  st.sentAt = opt.now();
  st.sentWords = words(en).length;
  stats.sent++;
  Promise.resolve()
    .then(() => opt.translate(en))
    .then(
      (zh) => onResult(z, g, en, zh),
      () => {
        if (g !== st.gen) stats.dropped++;
      },
    )
    .finally(() => {
      st.inflight = false;
      check(z);
    });
}

function update(z, raw) {
  const { st } = z;
  const t = String(raw || "").trim();
  if (t === st.text) return;
  if (!isContinuation(st.text, t)) st.sentWords = 0;
  st.text = t;
  st.changedAt = z.opt.now();
  if (!t) {
    st.shown = "";
    return;
  }
  check(z);
}

function reset(z) {
  const { st } = z;
  st.gen++;
  st.text = "";
  st.shown = "";
  st.sentWords = 0;
  st.sentAt = -Infinity;
  if (st.timer !== null) {
    z.opt.clearTimer(st.timer);
    st.timer = null;
  }
}

const withDefaults = (options) =>
  Object.fromEntries(Object.entries({ ...DEFAULTS, ...options }).map(([k, v]) => [k, v ?? DEFAULTS[k]]));

export function createLiveZh(options = {}) {
  const z = { opt: withDefaults(options), st: freshState(), stats: { sent: 0, dropped: 0, shown: 0 } };
  return {
    update: (t) => update(z, t),
    reset: () => reset(z),
    setEnabled(v) {
      z.st.enabled = !!v;
      if (!z.st.enabled) reset(z);
    },
    get inflight() {
      return z.st.inflight;
    },
    stats: z.stats,
  };
}
