// 講話時即時中文（暫定譯文）：句子還沒結束時，定期翻譯目前的英文，結果只顯示、不存檔
// - 節流：距上次送出 ≥ minGapMs，且新增 ≥ minWords 個詞（或變動後已等 ≥ maxWaitMs）才送
// - 同時最多一個請求（跨句也是）；句子定稿（reset）或文字已改變後回來的舊結果一律丟掉
// - canRun() 回傳 false（例如正式翻譯還在忙）就延後，不跟定稿譯文搶資源
// 純邏輯、不依賴 Node 或瀏覽器 API；personal（lib/）與 web（web/js/）共用同一份
const words = (s) => String(s || "").trim().split(/\s+/).filter(Boolean);

export function createLiveZh({
  translate, onText, minWords = 3, minGapMs = 700, maxWaitMs = 700, minTotalWords = 3,
  canRun = () => true, now = () => Date.now(), setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (t) => clearTimeout(t),
} = {}) {
  let gen = 0, text = "", sentWords = 0, sentAt = -Infinity, changedAt = 0, inflight = false, timer = null, enabled = true, shown = "";
  const stats = { sent: 0, dropped: 0, shown: 0 };
  function schedule(ms) { if (timer === null) timer = setTimer(() => { timer = null; check(); }, Math.max(20, ms)); }
  function check() {
    if (!enabled || inflight) return;
    const n = words(text).length;
    if (n < minTotalWords || text === shown) return;
    const t = now(), gap = t - sentAt;
    const added = n - sentWords;
    if (gap < minGapMs) return schedule(minGapMs - gap);
    const waited = t - changedAt;
    if (Math.abs(added) < minWords && waited < maxWaitMs) return schedule(maxWaitMs - waited);
    if (!canRun()) return schedule(150);
    fire();
  }
  function fire() {
    const g = gen, en = text;
    inflight = true; sentAt = now(); sentWords = words(en).length; stats.sent++;
    Promise.resolve().then(() => translate(en)).then((zh) => {
      if (g !== gen || !enabled || !zh) { stats.dropped++; return; }
      shown = en; stats.shown++; onText(zh, en);
    }, () => { if (g !== gen) stats.dropped++; }).finally(() => { inflight = false; check(); });
  }
  return {
    // 每次收到新的英文 partial 時呼叫
    update(t) {
      t = String(t || "").trim();
      if (t === text) return;
      // 文字被整個換掉（不是延伸）：視為新的一段
      if (text && !t.startsWith(words(text).slice(0, 2).join(" "))) { sentWords = 0; }
      text = t; changedAt = now();
      if (!t) { shown = ""; return; }
      check();
    },
    // 句子定稿（或清空）：舊請求的結果之後回來會被丟掉
    reset() { gen++; text = ""; shown = ""; sentWords = 0; sentAt = -Infinity; if (timer !== null) { clearTimer(timer); timer = null; } },
    setEnabled(v) { enabled = !!v; if (!enabled) this.reset(); },
    get inflight() { return inflight; },
    stats,
  };
}
