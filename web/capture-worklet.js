// AudioWorklet：麥克風 → 24 kHz 單聲道 Int16（OpenAI Realtime 需要 audio/pcm 24k），每 50 ms 送一包，附上 RMS 給 VAD 用
class Capture extends AudioWorkletProcessor {
  constructor() { super(); this.ratio = sampleRate / 24000; this.pos = 0; this.out = new Int16Array(1200); this.n = 0; this.sq = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (; this.pos < ch.length; this.pos += this.ratio) {
      const i = Math.floor(this.pos), f = this.pos - i;
      this.put(ch[i] * (1 - f) + (ch[i + 1] ?? ch[i]) * f);
    }
    this.pos -= ch.length;
    return true;
  }
  put(v) {
    v = Math.max(-1, Math.min(1, v));
    this.sq += v * v;
    this.out[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
    if (this.n === this.out.length) {
      const rms = Math.sqrt(this.sq / this.n);
      this.port.postMessage({ pcm: this.out.buffer, rms }, [this.out.buffer]);
      this.out = new Int16Array(1200); this.n = 0; this.sq = 0;
    }
  }
}
registerProcessor('capture', Capture);
