class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;
    this.out = new Int16Array(1600);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    if (this.ratio === 1) for (let i = 0; i < ch.length; i++) this.put(ch[i]);
    else {
      for (; this.pos < ch.length; this.pos += this.ratio) {
        const i = Math.floor(this.pos),
          f = this.pos - i;
        this.put(ch[i] * (1 - f) + (ch[i + 1] ?? ch[i]) * f);
      }
      this.pos -= ch.length;
    }
    return true;
  }
  put(v) {
    v = Math.max(-1, Math.min(1, v));
    this.out[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
    if (this.n === this.out.length) {
      this.port.postMessage(this.out.buffer, [this.out.buffer]);
      this.out = new Int16Array(1600);
      this.n = 0;
    }
  }
}
registerProcessor("capture", Capture);
