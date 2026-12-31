const ABBR = /\b(?:e\.g|i\.e|etc|vs|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|Fig|Eq|approx|cf|al)\.$/i;

export function splitSentences(text) {
  const out = [];
  let start = 0;
  const re = /[.!?]+["'”’)\]]*(?=\s+|$)|[。！？]+[」』”’)]*/g;
  let m;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const piece = text.slice(start, end);
    if (m[0] === "." && (ABBR.test(piece) || /(?:^|[\s.])[A-Z]\.$/.test(piece))) continue;
    if (piece.trim()) out.push({ text: piece.trim(), from: start, to: end, complete: true });
    start = end;
  }
  const rest = text.slice(start);
  if (rest.trim()) out.push({ text: rest.trim(), from: start, to: text.length, complete: false });
  return out;
}

export class Assembler {
  constructor({ maxChars = 220 } = {}) {
    this.maxChars = maxChars;
    this.rest = null;
  }
  get pending() {
    return this.rest ? this.rest.text : "";
  }
  push(text, start, end, { flush = false } = {}) {
    text = String(text || "")
      .replace(/\s+/g, " ")
      .trim();
    let segs = [];
    if (this.rest) segs.push(this.rest);
    if (text) segs.push({ text, start, end });
    this.rest = null;
    if (!segs.length) return [];
    let full = "",
      marks = [];
    for (const s of segs) {
      if (full) full += " ";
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
  flush(end) {
    return this.push("", end, end, { flush: true });
  }
}
const round = (x) => Math.round(x * 100) / 100;
