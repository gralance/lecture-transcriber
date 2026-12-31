// 手動比對：同一批句子分別送到舊介面 POST /api/ext/translate 與新介面 POST /v1/chat/completions，
// temperature 固定 0，輸出兩邊譯文是否完全一致與各自延遲。
// ⚠ 會載入本地模型、佔用 GPU：只對測試用的 App 執行（PORT 預設 5401，拒絕 5317–5320 的使用者 App）。
//   PORT=5401 node server.js &          # 先另外啟動一個測試用 App
//   node tools/compare-ext-api.mjs [--port 5401] [--model HY-MT1.5-1.8B-Q8_0.gguf]
const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((s) => s.trim().split(/\s+/)));
const PORT = +(args.port || process.env.PORT || 5401);
const MODEL = args.model || "HY-MT1.5-1.8B-Q8_0.gguf";
if (PORT >= 5317 && PORT <= 5320) { console.error(`拒絕：${PORT} 是使用者正在用的 App 的 port（5317–5320），請改用 5401 之類的測試 port`); process.exit(2); }
const BASE = `http://127.0.0.1:${PORT}`;

const SENTENCES = [
  ["en", "A hash table maps keys to values using a hash function."],
  ["en", "The midterm will cover chapters three through five. Bring a calculator."],
  ["en", "Recursion is when a function calls itself, e.g. to traverse a tree."],
  ["ja", "吾輩は猫である。名前はまだ無い。"],
  ["ja", "明日の講義は休講になります。"],
  ["ko", "오늘 수업은 자료구조에 관한 것입니다."],
  ["ko", "질문이 있으면 언제든지 물어보세요."],
  ["es", "La memoria caché reduce la latencia de acceso."],
  ["es", "El examen final será el próximo viernes."],
];

async function timed(fn) { const t0 = performance.now(); const out = await fn(); return { out, ms: Math.round(performance.now() - t0) }; }
async function legacy(text, lang) {
  const r = await fetch(BASE + "/api/ext/translate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, model: MODEL, lang, temperature: 0 }) });
  const j = await r.json(); return r.ok ? j.text : `ERROR ${r.status}: ${j.error}`;
}
async function v1(text, lang) {
  const r = await fetch(BASE + "/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer dummy" },
    body: JSON.stringify({ model: MODEL, source_lang: lang, temperature: 0, messages: [{ role: "user", content: text }] }) });
  const j = await r.json(); return r.ok ? j.choices[0].message.content : `ERROR ${r.status}: ${j.error?.message}`;
}

const health = await fetch(BASE + "/v1/models").then((r) => r.json()).catch((e) => ({ error: e.message }));
if (!health.data) { console.error(`連不上 ${BASE}/v1/models：`, health.error || health); process.exit(1); }
console.log(`App ${BASE}，模型 ${MODEL}；預熱中…`);
await fetch(BASE + "/api/ext/translate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ warm: true, model: MODEL }) });

const rows = [];
for (const [lang, text] of SENTENCES) {
  const a = await timed(() => legacy(text, lang));
  const b = await timed(() => v1(text, lang));
  rows.push({ lang, same: a.out === b.out ? "✓" : "✗", legacyMs: a.ms, v1Ms: b.ms, text: text.slice(0, 40), legacy: a.out, v1: b.out });
}
console.table(rows.map(({ lang, same, legacyMs, v1Ms, text }) => ({ lang, same, legacyMs, v1Ms, text })));
for (const r of rows.filter((x) => x.same === "✗")) console.log(`\n✗ [${r.lang}] ${r.text}\n  舊：${r.legacy}\n  新：${r.v1}`);
const same = rows.filter((r) => r.same === "✓").length;
console.log(`\n一致 ${same}/${rows.length}`);
process.exit(same === rows.length ? 0 : 1);
