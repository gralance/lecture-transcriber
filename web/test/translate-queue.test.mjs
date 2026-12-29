import test from 'node:test';
import assert from 'node:assert/strict';

// translate-queue.js 匯入 openai.js（用 localStorage / fetch）；用假的 fetch 模擬第一次失敗、第二次成功
globalThis.localStorage = { getItem: () => 'sk-test' };
let calls = 0;
globalThis.fetch = async () => (++calls === 1
  ? { ok: false, status: 500, json: async () => ({ error: { message: 'boom' } }) }
  : { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '譯文' } }] }) });
const { TranslateQueue } = await import('../js/translate-queue.js');

test('等待重試中的句子也算 busy，idle() 會等到它翻完', async () => {
  const done = [];
  const q = new TranslateQueue({ onDone: (l, zh) => done.push(zh), onError: () => {} });
  q.add({ en: 'Hello.' }, '');
  await new Promise((r) => setTimeout(r, 50)); // 第一次已失敗、正在等重試
  assert.equal(q.busy, 1);
  await q.idle(4000);
  assert.deepEqual(done, ['譯文']);
});
