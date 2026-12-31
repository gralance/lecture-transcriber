const HAN = /\p{Script=Han}/gu;
const LATIN = /[A-Za-z]/g;
const CJK_EDGE = /[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/u;

export function isMostlyChinese(text) {
  const s = String(text || "");
  const han = (s.match(HAN) || []).length;
  if (han < 2) return false;
  const latin = (s.match(LATIN) || []).length;
  return han * 3 >= latin;
}

export const startsCJK = (t) => CJK_EDGE.test(String(t).trim().charAt(0));
export const endsCJK = (t) => CJK_EDGE.test(String(t).trim().slice(-1));

export function joinWords(words) {
  let out = "";
  for (const w of words) {
    const t = String(w).trim();
    if (!t) continue;
    if (
      !out ||
      /^[,.?!;:%)\]]/.test(t) ||
      (endsCJK(out) && startsCJK(t)) ||
      /^[，。？！、；：）」』]/.test(t) ||
      /[，。？！、；：（「『]$/.test(out)
    )
      out += t;
    else out += " " + t;
  }
  return out;
}
