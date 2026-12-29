// 逐句中文翻譯工作（伺服器端 LLM，與轉寫並行）：把句子排進 translator 佇列，翻好後寫回
// - 錄音中：寫進 LiveSession 的記憶體並推給頁面（session 自己存檔）
// - 已結束：直接讀改寫 transcript.json
// - 精修中（isFrozen）：丟掉，精修完會重新排入
// 工作 key = 「課程/課堂#句號」，log 裡用這個就能找到是哪堂課的哪一句
export function createTranslationJobs({ translator, store, getConfig, liveSessionFor, isFrozen }) {
  const keyPrefix = (dir) => store.label(dir) + "#";

  async function applyTranslation(dir, i, en, zh, ms) {
    const s = liveSessionFor(dir);
    if (s) {
      const l = s.lines[i];
      if (l && l.en === en) { l.zh = zh; delete l.needsTranslate; s.send({ type: "zh", i, text: zh, ms, provider: getConfig().provider }); }
      if (!s.closed) return s.saveSoon();
    }
    if (isFrozen(dir)) return;
    await store.updateTranscript(dir, (t) => {
      const l = t.lines?.[i];
      if (!l || l.en !== en) return false; // 句子已被編輯 / 精修換掉
      l.zh = zh; delete l.needsTranslate;
    });
    store.writeExportsSoon(dir);
  }
  /** 串流中的部分譯文：設定「講話時即時顯示中文」開啟時才推給錄音中的頁面，不存檔 */
  function sendPartial(dir, i, en, text) {
    const s = liveSessionFor(dir), l = s?.lines[i];
    if (l && l.en === en && !l.zh && getConfig().liveZh !== false) s.send({ type: "zh-partial", i, text });
  }
  /** 排入一句；回傳是否真的排入（已在佇列 / 原文就是中文 → false） */
  function queueLine(dir, lines, line) {
    if (line.lang === "zh") return false;
    const ctx = lines.slice(Math.max(0, line.i - 2), line.i).map((x) => x?.en);
    return translator.enqueue({
      key: keyPrefix(dir) + line.i, en: line.en, ctx,
      onPartial: (t) => sendPartial(dir, line.i, line.en, t),
      onDone: (zh, ms) => applyTranslation(dir, line.i, line.en, zh, ms),
    });
  }
  /** 把這堂課還沒翻（或精修後需要重翻）的句子都排入；回傳排入幾句 */
  async function translateMissing(dir) {
    const t = await store.readTranscript(dir);
    let n = 0;
    for (const l of t.lines || []) if (l.en && (!l.zh || l.needsTranslate) && queueLine(dir, t.lines, l)) n++;
    return n;
  }
  const pending = (dir) => translator.pending(keyPrefix(dir));
  /** 等這堂課的翻譯都完成（最多 timeoutMs），並等寫檔結束 */
  async function waitIdle(dir, timeoutMs = 60000) {
    for (const t0 = Date.now(); pending(dir) && Date.now() - t0 < timeoutMs;) await new Promise((r) => setTimeout(r, 100));
    await store.withFile(dir, async () => {});
  }
  return { queueLine, translateMissing, pending, waitIdle };
}
