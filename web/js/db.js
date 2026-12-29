// IndexedDB
//   sessions：完整課堂（中繼資料 + 逐字稿 lines + 錄音段落 audioParts）
//   meta：只有中繼資料（標題、課程、日期、時長、狀態…），首頁清單只讀這個 → 1 萬堂課也很快
//   chunks：錄音片段，key = [sessionId, part, seq]
// putSession 在同一個 transaction 裡同時寫 sessions 與 meta，兩邊不會不一致。
const DB = 'lecture-transcriber', VER = 2;
const LOG = '[db]';
/** 不放進 meta 的大欄位 */
const HEAVY_FIELDS = ['lines', 'audioParts', 'refined'];

/** 完整課堂 → 只有中繼資料的副本 */
export function metaOf(session) {
  const meta = { ...session };
  for (const k of HEAVY_FIELDS) delete meta[k];
  return meta;
}

let dbp;
function open() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = (e) => {
      const d = r.result;
      if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks');
      if (!d.objectStoreNames.contains('meta')) {
        d.createObjectStore('meta', { keyPath: 'id' });
        if (e.oldVersion >= 1) migrateMetaFromSessions(r.transaction);
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
/** v1 → v2：把現有課堂的中繼資料複製到 meta（在升級 transaction 裡逐筆進行） */
function migrateMetaFromSessions(tx) {
  const meta = tx.objectStore('meta');
  let n = 0;
  tx.objectStore('sessions').openCursor().onsuccess = (e) => {
    const cursor = e.target.result;
    if (!cursor) { console.log(`${LOG} 升級到 v2：建立 ${n} 筆課堂中繼資料`); return; }
    meta.put(metaOf(cursor.value)); n++;
    cursor.continue();
  };
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
async function store(name, mode = 'readonly') { return (await open()).transaction(name, mode).objectStore(name); }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const byNewestFirst = (a, b) => (b.createdAt || '').localeCompare(a.createdAt || '');
/** 首頁清單：只有中繼資料（沒有逐字稿），新的在前 */
export async function listSessions() {
  return (await req((await store('meta')).getAll())).sort(byNewestFirst);
}
export async function getSession(id) { return req((await store('sessions')).get(id)); }
/** 寫入完整課堂（同時更新 meta） */
export async function putSession(s) {
  s.updatedAt = new Date().toISOString();
  const tx = (await open()).transaction(['sessions', 'meta'], 'readwrite');
  tx.objectStore('sessions').put(s);
  tx.objectStore('meta').put(metaOf(s));
  return done(tx);
}
/** 讀出完整課堂 → change(session) → 寫回；給只拿到中繼資料的首頁用（改名、標為中斷） */
export async function updateSession(id, change) {
  const s = await getSession(id);
  if (!s) return null;
  change(s);
  await putSession(s);
  return s;
}
/** 逐字稿、中繼資料與錄音在同一個 transaction 裡刪除：不會只刪一半而留下佔空間的孤兒錄音 */
export async function deleteSession(id) {
  const tx = (await open()).transaction(['sessions', 'meta', 'chunks'], 'readwrite');
  tx.objectStore('sessions').delete(id);
  tx.objectStore('meta').delete(id);
  tx.objectStore('chunks').delete(IDBKeyRange.bound([id], [id, []]));
  return done(tx);
}
/** 逐字稿全文搜尋（英文與中文，不分大小寫）：cursor 一堂一堂讀，找到 limit 句就停。回傳 [{ session: 中繼資料, line }] */
export async function searchLines(query, limit = 50) {
  const q = query.toLowerCase(), hits = [];
  const sessions = await store('sessions');
  return new Promise((res, rej) => {
    const r = sessions.openCursor();
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const cursor = r.result;
      if (!cursor || hits.length >= limit) return res(hits);
      for (const line of cursor.value.lines || []) {
        if (hits.length >= limit) break;
        if (((line.en || '') + ' ' + (line.zh || '')).toLowerCase().includes(q)) hits.push({ session: metaOf(cursor.value), line });
      }
      cursor.continue();
    };
  });
}
export async function putChunk(id, part, seq, blob) { return req((await store('chunks', 'readwrite')).put(blob, [id, part, seq])); }
/** 取得某一段錄音（多個 Blob 合併） */
export async function getPartBlob(id, part, mime) {
  const blobs = await req((await store('chunks')).getAll(IDBKeyRange.bound([id, part], [id, part, Infinity])));
  return blobs.length ? new Blob(blobs, { type: mime || blobs[0].type }) : null;
}
/** 請瀏覽器不要在空間不足時清掉資料（Safari 會評估；加到主畫面的 PWA 較不會被清） */
export async function persist() { try { return await navigator.storage?.persist?.(); } catch { return false; } }
