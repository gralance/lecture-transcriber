// IndexedDB：sessions（逐字稿與中繼資料）、chunks（錄音片段，key = [sessionId, part, seq]）
const DB = 'lecture-transcriber', VER = 1;
let dbp;
function open() {
  return (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('sessions')) d.createObjectStore('sessions', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function store(name, mode = 'readonly') { return (await open()).transaction(name, mode).objectStore(name); }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export async function listSessions() {
  const all = await req((await store('sessions')).getAll());
  return all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}
export async function getSession(id) { return req((await store('sessions')).get(id)); }
export async function putSession(s) { s.updatedAt = new Date().toISOString(); return req((await store('sessions', 'readwrite')).put(s)); }
/** 逐字稿與錄音在同一個 transaction 裡刪除：不會只刪一半而留下佔空間的孤兒錄音 */
export async function deleteSession(id) {
  const tx = (await open()).transaction(['sessions', 'chunks'], 'readwrite');
  tx.objectStore('sessions').delete(id);
  tx.objectStore('chunks').delete(IDBKeyRange.bound([id], [id, []]));
  return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
}
export async function putChunk(id, part, seq, blob) { return req((await store('chunks', 'readwrite')).put(blob, [id, part, seq])); }
/** 取得某一段錄音（多個 Blob 合併） */
export async function getPartBlob(id, part, mime) {
  const blobs = await req((await store('chunks')).getAll(IDBKeyRange.bound([id, part], [id, part, Infinity])));
  return blobs.length ? new Blob(blobs, { type: mime || blobs[0].type }) : null;
}
/** 請瀏覽器不要在空間不足時清掉資料（Safari 會評估；加到主畫面的 PWA 較不會被清） */
export async function persist() { try { return await navigator.storage?.persist?.(); } catch { return false; } }
