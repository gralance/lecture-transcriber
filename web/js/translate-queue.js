// 翻譯佇列：每句完成後送翻譯，最多 3 句同時進行；失敗重試 2 次。中文一次顯示（不串流）。
import { translate } from './openai.js';
export class TranslateQueue {
  constructor({ onDone, onError, concurrency = 3 }) { Object.assign(this, { onDone, onError, concurrency }); this.q = []; this.active = 0; this.waiting = 0; this.dead = false; }
  add(line, context) { if (this.dead || !line.en) return; this.q.push({ line, context, tries: 0 }); this.pump(); }
  // 包含等待重試中的句子：否則 idle() 會在重試前就結束，結束錄音時最後幾句沒翻到
  get busy() { return this.active + this.q.length + this.waiting; }
  pump() {
    while (!this.dead && this.active < this.concurrency && this.q.length) {
      const job = this.q.shift(); this.active++;
      translate(job.line.en, job.context).then((zh) => { this.onDone(job.line, zh); }, (e) => {
        if (e.name === 'NoKey' || e.status === 401) { this.dead = true; this.onError?.(e, true); return; }
        if (++job.tries <= 2) { this.waiting++; setTimeout(() => { this.waiting--; this.q.unshift(job); this.pump(); }, 1500 * job.tries); }
        else this.onError?.(e, false);
      }).finally(() => { this.active--; this.pump(); });
    }
  }
  async idle(ms) { const t = Date.now(); while (this.busy && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 150)); }
}
