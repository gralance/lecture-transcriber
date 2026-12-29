// 簡易 VAD（純邏輯）：決定何時對 Realtime 送 commit（gpt-live-transcribe 不支援 server VAD）
// feed(rms, ms) 回傳 'commit' | 'clear' | 'idle' | null
export class Vad {
  constructor({ silenceMs = 550, maxTurnMs = 12000, minTurnMs = 300, idleMs = 2000 } = {}) {
    Object.assign(this, { silenceMs, maxTurnMs, minTurnMs, idleMs });
    this.floor = 0.003; this.reset(); this.quietMs = 0; this.idleSent = false;
  }
  reset() { this.turnMs = 0; this.speechMs = 0; this.silence = 0; }
  feed(rms, ms) {
    // 噪音底線：安靜時慢慢跟上，講話時幾乎不動
    this.floor = rms < this.floor ? this.floor * 0.9 + rms * 0.1 : this.floor * 0.999 + rms * 0.001;
    const speech = rms > Math.max(0.008, this.floor * 2.5);
    this.turnMs += ms;
    if (speech) { this.speechMs += ms; this.silence = 0; this.quietMs = 0; this.idleSent = false; }
    else { this.silence += ms; this.quietMs += ms; }
    if (this.speechMs >= this.minTurnMs && (this.silence >= this.silenceMs || this.turnMs >= this.maxTurnMs && this.silence >= 100 || this.turnMs >= this.maxTurnMs + 3000)) {
      this.reset(); return 'commit';
    }
    if (this.speechMs < this.minTurnMs && this.silence >= 1500 && this.turnMs >= 1500) { this.reset(); return 'clear'; }
    if (!this.idleSent && this.quietMs >= this.idleMs) { this.idleSent = true; return 'idle'; }
    return null;
  }
}
