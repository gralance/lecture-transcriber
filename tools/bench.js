// 延迟测试：把 16kHz WAV 以真实速度串流进 /live，量测每个字第一次出现在 partial/final 的延迟
// 用法：node tools/bench.js test.wav   （服务器须已在跑）
import fs from "node:fs";
import WebSocket from "ws";
const PORT = +process.env.PORT || 5317, BASE = `http://127.0.0.1:${PORT}`;
const file = process.argv[2];
const buf = fs.readFileSync(file);
const pcm = new Int16Array(buf.buffer.slice(buf.byteOffset + 44, buf.byteOffset + buf.length - ((buf.length - 44) % 2)));
const norm = (t) => t.toLowerCase().replace(/[^a-z0-9' ]/g, " ").split(/\s+/).filter(Boolean);

// 1) 参考答案：整段丢给 whisper-server 拿字级时间戳
const fd = new FormData();
fd.append("file", new Blob([buf], { type: "audio/wav" }), "a.wav");
fd.append("response_format", "verbose_json");
const ref = await (await fetch(`http://127.0.0.1:${PORT + 1}/inference`, { method: "POST", body: fd })).json();
const gt = [];
// token 合并成词（开头没空格的 token 并入前一个词）
const merged = [];
for (const s of ref.segments) for (const w of s.words || []) {
  const t = w.word || "";
  if (merged.length && !/^\s/.test(t)) { merged.at(-1).t += t; merged.at(-1).end = w.end; } else merged.push({ t, end: w.end });
}
for (const m of merged) for (const x of norm(m.t)) gt.push({ w: x, end: m.end });

// 2) 建立 session 并串流
const sess = await (await fetch(`${BASE}/api/sessions`, { method: "POST", body: JSON.stringify({ course: "_bench", title: "bench" }) })).json();
const ws = new WebSocket(`ws://127.0.0.1:${PORT}/live?id=${sess.id}`);
await new Promise((r) => ws.on("open", r));
const finals = []; let partial = "", t0 = 0; const firstSeen = []; const inf = [];
const zhT = new Map(); // i -> { fin, first, done }（中文：句子确认 → 第一个字 → 整句）
const update = () => {
  const words = norm(finals.join(" ") + " " + partial);
  const now = (performance.now() - t0) / 1000;
  // 贪婪对齐：显示的每个词在参考答案往后 6 个词内找相同者
  let g = 0;
  for (const w of words) {
    for (let j = g; j < Math.min(gt.length, g + 6); j++) if (gt[j].w === w) { if (firstSeen[j] === undefined) firstSeen[j] = now; g = j + 1; break; }
  }
};
let done;
ws.on("message", (d) => {
  const m = JSON.parse(String(d));
  if (m.type === "partial") { partial = m.text; if (m.ms) inf.push(m.ms); update(); }
  if (m.type === "final") { finals.push(m.line.en); partial = ""; update(); zhT.set(m.line.i, { fin: performance.now() }); }
  if (m.type === "zh-partial" || m.type === "zh") { const z = zhT.get(m.i); if (z) { z.first ??= performance.now(); if (m.type === "zh") { z.done = performance.now(); z.zh = m.text; } } }
  if (m.type === "stopped") done();
});
const CH = 1600; t0 = performance.now();
for (let i = 0; i < pcm.length; i += CH) {
  ws.send(Buffer.from(pcm.slice(i, i + CH).buffer));
  const wait = t0 + ((i + CH) / 16000) * 1000 - performance.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}
await new Promise((r) => setTimeout(r, 2500));
ws.send(JSON.stringify({ type: "stop" }));
await new Promise((r) => (done = r));
for (let k = 0; k < 100 && [...zhT.values()].some((z) => !z.done); k++) await new Promise((r) => setTimeout(r, 100)); // 等最后几句翻完
ws.close();
await fetch(`${BASE}/api/sessions/${sess.id}`, { method: "DELETE" });

const lat = gt.map((g, n) => firstSeen[n] - g.end).filter((x) => x > -1).sort((a, b) => a - b);
const q = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
inf.sort((a, b) => a - b);
console.log(`字数 ${gt.length}，量到 ${lat.length}`);
console.log(`首次出现延迟（秒，相对该字说完）：中位 ${q(lat, .5).toFixed(2)}  P90 ${q(lat, .9).toFixed(2)}  最大 ${lat.at(-1).toFixed(2)}`);
console.log(`whisper 每轮推理（ms）：中位 ${q(inf, .5)}  P90 ${q(inf, .9)}  轮数 ${inf.length}`);
const hyp = norm(finals.join(" ")), ref2 = gt.map((g) => g.w);
// WER（对整段离线结果）
const D = Array.from({ length: ref2.length + 1 }, (_, i) => [i]);
for (let j = 1; j <= hyp.length; j++) D[0][j] = j;
for (let i = 1; i <= ref2.length; i++) for (let j = 1; j <= hyp.length; j++) D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (ref2[i - 1] === hyp[j - 1] ? 0 : 1));
console.log(`与离线整段转写的差异 WER：${((D[ref2.length][hyp.length] / ref2.length) * 100).toFixed(1)}%`);
const zs = [...zhT.values()].filter((z) => z.done);
if (zs.length) {
  const ff = zs.map((z) => z.first - z.fin).sort((a, b) => a - b), fd2 = zs.map((z) => z.done - z.fin).sort((a, b) => a - b);
  console.log(`中文（${zs.length}/${zhT.size} 句，ms，相对英文句子确认）：第一个字 中位 ${q(ff, .5).toFixed(0)} P90 ${q(ff, .9).toFixed(0)}；整句 中位 ${q(fd2, .5).toFixed(0)} P90 ${q(fd2, .9).toFixed(0)}`);
}
console.log("--- 最终逐字稿 ---\n" + finals.map((t, n) => t + (zhT.get(n)?.zh ? "\n  " + zhT.get(n).zh : "")).join("\n"));
