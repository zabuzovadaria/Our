// Хранилище на телефоне. Ключ пары лежит здесь как ключ WebCrypto.
// Сообщения и записи в кэше — тот же шифр, что на сервере.
import type { OutgoingMessage, WireMessage } from '../../../shared/types.ts';

const NAME = 'our';
const STORES = ['kv', 'messages', 'outbox', 'media'] as const;
type Store = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('kv');
      d.createObjectStore('messages', { keyPath: 'id' }).createIndex('seq', 'seq');
      d.createObjectStore('outbox', { keyPath: 'id' });
      d.createObjectStore('media', { keyPath: 'id' }).createIndex('at', 'at');
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

async function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const d = await db();
  return new Promise<T>((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const kv = {
  get: <T>(key: string) => run<T | undefined>('kv', 'readonly', (s) => s.get(key)),
  set: (key: string, value: unknown) => run('kv', 'readwrite', (s) => void s.put(value, key)),
  del: (key: string) => run('kv', 'readwrite', (s) => void s.delete(key)),
};

const KEEP_MESSAGES = 400;

export const messageCache = {
  async all(): Promise<WireMessage[]> {
    const list = await run<WireMessage[]>('messages', 'readonly', (s) => s.getAll());
    return list.sort((a, b) => a.seq - b.seq);
  },
  async put(list: WireMessage[]): Promise<void> {
    if (!list.length) return;
    await run('messages', 'readwrite', (s) => {
      for (const m of list) s.put(m);
    });
  },
  /** Держим только хвост истории: остальное подгружается с сервера. */
  async trim(): Promise<void> {
    const all = await this.all();
    if (all.length <= KEEP_MESSAGES) return;
    const drop = all.slice(0, all.length - KEEP_MESSAGES);
    await run('messages', 'readwrite', (s) => {
      for (const m of drop) s.delete(m.id);
    });
  },
  clear: () => run('messages', 'readwrite', (s) => void s.clear()),
};

/** Сообщения, набранные без сети. В очередь ложится уже шифр. */
export const outbox = {
  all: () => run<OutgoingMessage[]>('outbox', 'readonly', (s) => s.getAll()),
  put: (m: OutgoingMessage) => run('outbox', 'readwrite', (s) => void s.put(m)),
  del: (id: string) => run('outbox', 'readwrite', (s) => void s.delete(id)),
  clear: () => run('outbox', 'readwrite', (s) => void s.clear()),
};

export interface CachedMedia {
  id: string;
  iv: string;
  data: ArrayBuffer;
  at: number;
}

const KEEP_MEDIA = 60;
const KEEP_MEDIA_BYTES = 160 * 1024 * 1024;
/** Размеры файлов в кэше отдельно от самих файлов: чтобы решить, что стереть, не читая мегабайты. */
const MEDIA_INDEX = 'media.index';
type MediaIndex = Record<string, { at: number; size: number }>;

export const mediaStore = {
  get: (id: string) => run<CachedMedia | undefined>('media', 'readonly', (s) => s.get(id)),
  async put(item: CachedMedia): Promise<void> {
    const d = await db();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(['media', 'kv', 'outbox'], 'readwrite');
      const media = tx.objectStore('media');
      const kvs = tx.objectStore('kv');
      media.put(item);
      const idxReq = kvs.get(MEDIA_INDEX);
      const outReq = tx.objectStore('outbox').getAll();
      outReq.onsuccess = () => {
        const index: MediaIndex = { ...(idxReq.result as MediaIndex | undefined) };
        index[item.id] = { at: item.at, size: item.data.byteLength };
        // Файл, который ещё ждёт отправки, стирать нельзя: иначе сообщение уйдёт без него.
        const waiting = new Set((outReq.result as { upload?: string }[]).map((m) => m.upload).filter(Boolean));
        const newest = Object.entries(index).sort((a, b) => b[1].at - a[1].at);
        let bytes = 0;
        newest.forEach(([id, v], i) => {
          bytes += v.size;
          if (id !== item.id && !waiting.has(id) && (i >= KEEP_MEDIA || bytes > KEEP_MEDIA_BYTES)) {
            media.delete(id);
            delete index[id];
          }
        });
        kvs.put(index, MEDIA_INDEX);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  },
  clear: async () => {
    await run('media', 'readwrite', (s) => void s.clear());
    await kv.del(MEDIA_INDEX);
  },
};

/** Выход с телефона: ключ, кэш переписки и записи стираются. */
export async function wipeAll(): Promise<void> {
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const tx = d.transaction([...STORES], 'readwrite');
    for (const s of STORES) tx.objectStore(s).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
