// 語言判斷小工具（純邏輯；personal 的 lib/ 與 web/js/ 共用同一份）
// 「自動多語言」模式下，教授講中文的句子直接顯示（轉成臺灣繁體），不用再翻譯
const HAN = /\p{Script=Han}/gu;
const LATIN = /[A-Za-z]/g;
const CJK_EDGE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u; // 漢字與全形標點

/** 大部分是中文？一個漢字大約抵一個英文詞（約 3 個字母）；至少要 2 個漢字 */
export function isMostlyChinese(text) {
  const s = String(text || "");
  const han = (s.match(HAN) || []).length;
  if (han < 2) return false;
  const latin = (s.match(LATIN) || []).length;
  return han * 3 >= latin;
}

/** 這個詞片段（whisper token）是否以中日韓字元開頭 / 結尾 */
export const startsCJK = (t) => CJK_EDGE.test(String(t).trim().charAt(0));
export const endsCJK = (t) => CJK_EDGE.test(String(t).trim().slice(-1));

/** 把詞接成一句：英文用空格、標點前不空格；中文字之間不加空格 */
export function joinWords(words) {
  let out = "";
  for (const w of words) {
    const t = String(w).trim();
    if (!t) continue;
    if (!out || /^[,.?!;:%)\]]/.test(t) || (endsCJK(out) && startsCJK(t)) || /^[，。？！、；：）」』]/.test(t) || /[，。？！、；：（「『]$/.test(out)) out += t;
    else out += " " + t;
  }
  return out;
}
