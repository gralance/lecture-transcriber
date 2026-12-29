// 句子組裝（純邏輯，可在 node 測試）：把即時轉寫的每段完成文字切成完整句子，並依字數比例估計每句的起訖時間。
const ABBR = /\b(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|Fig|Eq|approx|cf|al)\.$/i;

/** 切句。回傳 [{text, from, to}]（from/to 為字元位置）；最後一段若沒有句尾標點則 complete=false */
export function splitSentences(text) {
  const out = [];
  let start = 0;
  const re = /[.!?]+["'”’)\]]*(?=\s+|$)|[。！？]+[」』”’)]*/g; // 中文句號後面不一定有空格
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const piece = text.slice(start, end);
    // 縮寫（e.g.、Dr.）或單一大寫字母（U.S.、J. Smith）不算句尾
    if (m[0] === '.' && (ABBR.test(piece) || /(?:^|[\s.])[A-Z]\.$/.test(piece))) continue;
    if (piece.trim()) out.push({ text: piece.trim(), from: start, to: end, complete: true });
    start = end;
  }
  const rest = text.slice(start);
  if (rest.trim()) out.push({ text: rest.trim(), from: start, to: text.length, complete: false });
  return out;
}

/**
 * Assembler：push(text, start, end, {flush}) 回傳完成的句子 [{en, start, end}]。
 * 沒有句尾標點的尾巴會先保留，等下一段一起組；flush=true（長時間停頓 / 結束）或太長時直接輸出。
 */
export class Assembler {
  constructor({ maxChars = 220 } = {}) { this.maxChars = maxChars; this.rest = null; }
  get pending() { return this.rest ? this.rest.text : ''; }
  push(text, start, end, { flush = false } = {}) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    let segs = [];
    if (this.rest) segs.push(this.rest);
    if (text) segs.push({ text, start, end });
    this.rest = null;
    if (!segs.length) return [];
    // 合併成一段文字，記錄每個字元位置對應的時間
    let full = '', marks = [];
    for (const s of segs) {
      if (full) full += ' ';
      marks.push({ at: full.length, len: s.text.length, start: s.start, end: s.end });
      full += s.text;
    }
    const timeAt = (pos) => {
      for (const k of marks) {
        if (pos <= k.at + k.len) {
          const f = k.len ? Math.min(1, Math.max(0, (pos - k.at) / k.len)) : 0;
          return k.start + (k.end - k.start) * f;
        }
      }
      const l = marks[marks.length - 1];
      return l.end;
    };
    const out = [];
    for (const p of splitSentences(full)) {
      const s = { en: p.text, start: round(timeAt(p.from)), end: round(timeAt(p.to)) };
      if (p.complete || flush || p.text.length >= this.maxChars) out.push(s);
      else this.rest = { text: p.text, start: s.start, end: s.end };
    }
    return out;
  }
  flush(end) { return this.push('', end, end, { flush: true }); }
}
const round = (x) => Math.round(x * 100) / 100;
