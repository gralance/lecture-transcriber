// OpenAI Realtime 轉寫連線（WebSocket，短期 client secret 放在 subprotocol）
// 斷線會自動重新取得 secret 並重連；斷線期間音訊先排隊，已顯示的逐字稿不會消失。
import { createTranscriptionSecret } from './openai.js';
import { Vad } from './vad.js';
import { t } from './i18n.js';

const URL_ = 'wss://api.openai.com/v1/realtime?intent=transcription';
const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };

export class Transcriber {
  /** cb: onPartial(text), onFinal({text, start, end}), onIdle(), onStatus(text, warn), onFatal(err) */
  constructor(cb) {
    this.cb = cb; this.ws = null; this.queue = []; this.stopped = false; this.retry = 0;
    this.vad = new Vad();
    this.sec = 0;            // 送出的音訊總秒數（時間軸，由 app 設定起點）
    this.turnStart = null;   // 目前這段（尚未 commit）的開始時間
    this.turnMs = 0;
    this.fifo = [];          // 已 commit、等 server 確認的段落 {start, end, sent}
    this.items = new Map();  // item_id -> {text, done, start, end, seen}
    this.order = [];         // item_id，依 commit 順序
  }
  setBase(sec) { this.sec = sec; }
  async connect() {
    if (this.stopped) return;
    let secret;
    try { secret = await createTranscriptionSecret(); }
    catch (e) {
      if (e.name === 'NoKey' || e.status === 401 || e.status === 403) return this.cb.onFatal?.(e);
      return this.reconnectLater(t('rt.tokenFailed', { msg: e.message }));
    }
    if (this.stopped) return;
    const ws = new WebSocket(URL_, ['realtime', 'openai-insecure-api-key.' + secret]);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0; this.cb.onStatus?.('');
      while (this.queue.length && ws.readyState === 1) this.sendRaw(this.queue.shift());
    };
    ws.onmessage = (ev) => { try { this.onEvent(JSON.parse(ev.data)); } catch (e) { console.warn(e); } };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.salvage();
      if (!this.stopped) this.reconnectLater(t('rt.dropped', { code: ev.code }));
    };
    ws.onerror = () => {};
  }
  reconnectLater(msg) {
    if (this.stopped) return;
    this.cb.onStatus?.(msg, true);
    const wait = Math.min(15000, 800 * 2 ** this.retry++);
    clearTimeout(this.rt); this.rt = setTimeout(() => this.connect(), wait);
  }
  sendRaw(m) {
    if (m.type === 'input_audio_buffer.commit') { const f = this.fifo.find((x) => x.queued === m); if (f) f.sent = true; }
    this.ws.send(JSON.stringify(m));
  }
  send(m) {
    if (this.ws?.readyState === 1 && !this.queue.length) this.sendRaw(m);
    // 斷線太久時只丟音訊（約 5 分鐘上限）；commit / clear 一定保留，否則之後每段的時間都會錯位
    else if (this.queue.length < 6000 || m.type !== 'input_audio_buffer.append') this.queue.push(m);
  }
  /** 收到一包 24k PCM16 */
  audio(pcm, rms) {
    const ms = (pcm.byteLength / 2 / 24000) * 1000;
    if (this.turnStart == null) { this.turnStart = this.sec; this.turnMs = 0; }
    this.send({ type: 'input_audio_buffer.append', audio: b64(pcm) });
    this.sec += ms / 1000; this.turnMs += ms;
    const act = this.vad.feed(rms, ms);
    if (act === 'commit') this.commit();
    else if (act === 'clear') { this.send({ type: 'input_audio_buffer.clear' }); this.turnStart = null; }
    else if (act === 'idle' && !this.fifo.length && !this.openItems().length) this.cb.onIdle?.();
  }
  commit() {
    if (this.turnStart == null || this.turnMs < 120) return;
    const m = { type: 'input_audio_buffer.commit' };
    this.fifo.push({ start: this.turnStart, end: this.sec, queued: m, sent: false });
    this.turnStart = null;
    this.send(m);
  }
  item(id) {
    let it = this.items.get(id);
    if (!it) { it = { id, text: '', done: false, start: null, end: null }; this.items.set(id, it); }
    return it;
  }
  openItems() { return [...this.items.values()].filter((x) => !x.emitted); }
  /** 已 commit 的段落依 commit 順序，其餘（還沒收到 committed 事件）接在後面 */
  itemIdsInOrder() { return [...this.order, ...[...this.items.keys()].filter((k) => !this.order.includes(k))]; }
  partialText() {
    return this.itemIdsInOrder().map((k) => this.items.get(k)).filter((x) => x && !x.emitted).map((x) => x.text).join(' ').trim();
  }
  onEvent(e) {
    switch (e.type) {
      case 'conversation.item.input_audio_transcription.delta':
        this.item(e.item_id).text += e.delta || ''; this.cb.onPartial?.(this.partialText()); break;
      case 'input_audio_buffer.committed': {
        const it = this.item(e.item_id), f = this.fifo.shift();
        if (f) { it.start = f.start; it.end = f.end; }
        if (!this.order.includes(e.item_id)) this.order.push(e.item_id);
        this.drain(); break;
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const it = this.item(e.item_id); it.text = e.transcript ?? it.text; it.done = true; this.drain(); break;
      }
      case 'conversation.item.input_audio_transcription.failed': {
        const it = this.item(e.item_id); it.done = true; this.drain(); break;
      }
      case 'error': {
        const msg = e.error?.message || 'unknown error';
        if (/buffer too small|buffer.*empty/i.test(msg)) { this.fifo.shift(); break; } // commit 太短，忽略
        this.cb.onStatus?.('⚠ ' + msg, true); break;
      }
    }
  }
  /** 依 commit 順序輸出已完成的段落（completed 可能亂序到達） */
  drain() {
    while (this.order.length) {
      const it = this.items.get(this.order[0]);
      if (!it?.done || it.start == null) break;
      this.order.shift(); it.emitted = true; this.items.delete(it.id);
      if (it.text.trim()) this.cb.onFinal?.({ text: it.text.trim(), start: it.start, end: it.end });
    }
    this.cb.onPartial?.(this.partialText());
  }
  /** 斷線時：已有部分文字但沒等到完成的段落，直接當成最終文字保留 */
  salvage() {
    const fallback = this.sec;
    this.fifo = this.fifo.filter((f) => !f.sent);
    for (const k of this.itemIdsInOrder()) {
      const it = this.items.get(k); if (!it || it.emitted) continue;
      it.emitted = true;
      if (it.text.trim()) this.cb.onFinal?.({ text: it.text.trim(), start: it.start ?? Math.max(0, fallback - 5), end: it.end ?? fallback });
    }
    this.items.clear(); this.order = [];
    // 未 commit 的音訊在 server 端已遺失；重新開始一段
    this.turnStart = null; this.vad.reset();
    this.cb.onPartial?.('');
  }
  /** 結束：commit 最後一段，最多等 4 秒讓結果回來 */
  async stop() {
    this.commit();
    const t0 = Date.now();
    while (Date.now() - t0 < 4000 && this.ws?.readyState === 1 && (this.fifo.length || this.order.length)) await new Promise((r) => setTimeout(r, 100));
    this.stopped = true; clearTimeout(this.rt);
    const ws = this.ws; this.ws = null;
    this.salvage();
    try { ws?.close(); } catch {}
  }
}
