import type { ParsedPost } from "./parser";

const DB_NAME = "x-media-vault-db";
const DB_VERSION = 1;
const STORE = "mediaBlobs";

interface BlobRecord {
  key: string;
  postId: string;
  index: number;
  blob: Blob;
  size: number;
  cachedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "key" });
        store.createIndex("postId", "postId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function mediaBlobKey(postId: string, index: number): string {
  return `${postId}_${index}`;
}

export async function putMediaBlob(postId: string, index: number, blob: Blob): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const rec: BlobRecord = {
      key: mediaBlobKey(postId, index),
      postId,
      index,
      blob,
      size: blob.size,
      cachedAt: Date.now(),
    };
    tx.objectStore(STORE).put(rec);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getMediaBlob(postId: string, index: number): Promise<Blob | null> {
  const db = await openDb();
  const result = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(mediaBlobKey(postId, index));
    req.onsuccess = () => {
      const rec = req.result as BlobRecord | undefined;
      resolve(rec ? rec.blob : null);
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return result;
}

export async function deletePostBlobs(postId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const idx = tx.objectStore(STORE).index("postId");
    const req = idx.openCursor(IDBKeyRange.only(postId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function clearAllBlobs(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getCacheStats(): Promise<{ count: number; bytes: number }> {
  const db = await openDb();
  const stats = await new Promise<{ count: number; bytes: number }>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => {
      const all = (req.result as BlobRecord[]) ?? [];
      let bytes = 0;
      for (const r of all) bytes += r.size;
      resolve({ count: all.length, bytes });
    };
    req.onerror = () => reject(req.error);
  });
  db.close();
  return stats;
}

export async function cachePostMedia(post: ParsedPost): Promise<number> {
  let saved = 0;
  for (let i = 0; i < post.media.length; i += 1) {
    const existing = await getMediaBlob(post.id, i);
    if (existing) {
      saved += 1;
      continue;
    }
    try {
      const res = await fetch(post.media[i].url);
      if (!res.ok) continue;
      const blob = await res.blob();
      await putMediaBlob(post.id, i, blob);
      saved += 1;
    } catch {
      // ignore failed media fetch
    }
  }
  return saved;
}
