import { translate } from "./openai.js";
export class TranslateQueue {
  constructor({ onDone, onError, concurrency = 3 }) {
    Object.assign(this, { onDone, onError, concurrency });
    this.q = [];
    this.active = 0;
    this.waiting = 0;
    this.dead = false;
  }
  add(line, context) {
    if (this.dead || !line.en) return;
    this.q.push({ line, context, tries: 0 });
    this.pump();
  }
  get busy() {
    return this.active + this.q.length + this.waiting;
  }
  pump() {
    while (!this.dead && this.active < this.concurrency && this.q.length) {
      const job = this.q.shift();
      this.active++;
      translate(job.line.en, job.context)
        .then(
          (zh) => {
            this.onDone(job.line, zh);
          },
          (e) => {
            if (e.name === "NoKey" || e.status === 401) {
              this.dead = true;
              this.onError?.(e, true);
              return;
            }
            if (++job.tries <= 2) {
              this.waiting++;
              setTimeout(() => {
                this.waiting--;
                this.q.unshift(job);
                this.pump();
              }, 1500 * job.tries);
            } else this.onError?.(e, false);
          },
        )
        .finally(() => {
          this.active--;
          this.pump();
        });
    }
  }
  async idle(ms) {
    const t = Date.now();
    while (this.busy && Date.now() - t < ms) await new Promise((r) => setTimeout(r, 150));
  }
}
