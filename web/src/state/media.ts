// Голосовые, кружочки, фото, файлы и картинка профиля. На сервер и в кэш телефона уходит только шифр.
import { create } from 'zustand';
import { ApiError, downloadBinary, uploadBinary } from '../lib/api.ts';
import { type Bytes, fromB64, toB64 } from '../lib/b64.ts';
import { mediaAad, open, seal } from '../lib/crypto.ts';
import { mediaStore } from '../lib/idb.ts';
import { getKey, pairId } from './session.ts';

/** Ход загрузки и скачивания по id файла: 0…1. Нет записи — ничего не идёт. */
export const useTransfers = create<Record<string, number>>(() => ({}));

const setProgress = (id: string, frac: number | null): void => {
  const next = { ...useTransfers.getState() };
  if (frac === null) delete next[id];
  else next[id] = frac;
  useTransfers.setState(next, true);
};

/** Шифрует файл и кладёт шифр в кэш телефона. Возвращает id, под которым он уйдёт на сервер. */
export async function encryptToCache(plain: Bytes): Promise<string> {
  const id = crypto.randomUUID();
  const { iv, ct } = await seal(getKey(), plain, mediaAad(pairId(), id));
  await mediaStore.put({ id, iv: toB64(iv), data: ct.buffer, at: Date.now() });
  return id;
}

/** Отправляет шифр из кэша на сервер. Повторный вызов после обрыва сети безопасен. */
export async function uploadFromCache(id: string): Promise<void> {
  const item = await mediaStore.get(id);
  if (!item) throw new Error('Файл не найден на телефоне');
  try {
    setProgress(id, 0);
    await uploadBinary(`/api/media/${id}`, new Uint8Array(item.data), item.iv, (f) => setProgress(id, f));
  } catch (e) {
    // 409: файл уже загружен прошлой попыткой
    if (!(e instanceof ApiError && e.status === 409)) throw e;
  } finally {
    setProgress(id, null);
  }
}

/** Расшифрованное держим в памяти недолго: лента прокручивается туда-сюда, а расшифровка не бесплатна. */
const decrypted = new Map<string, Promise<Blob>>();
const KEEP_DECRYPTED = 30;

async function fetchDecrypted(id: string, mime: string): Promise<Blob> {
  let item = await mediaStore.get(id).catch(() => undefined);
  if (!item) {
    setProgress(id, 0);
    try {
      const { data, iv } = await downloadBinary(`/api/media/${id}`, (f) => setProgress(id, f));
      item = { id, iv, data, at: Date.now() };
    } finally {
      setProgress(id, null);
    }
    void mediaStore.put(item).catch(() => {});
  }
  const plain = await open(getKey(), fromB64(item.iv), item.data, mediaAad(pairId(), id));
  return new Blob([plain], { type: mime });
}

/**
 * Достаёт шифр из кэша или с сервера и расшифровывает в памяти.
 * Расшифрованные байты на телефон не сохраняются.
 */
export function loadDecrypted(id: string, mime: string): Promise<Blob> {
  const hit = decrypted.get(id);
  if (hit) {
    decrypted.delete(id);
    decrypted.set(id, hit);
    return hit;
  }
  const p = fetchDecrypted(id, mime);
  decrypted.set(id, p);
  p.catch(() => decrypted.delete(id));
  while (decrypted.size > KEEP_DECRYPTED) decrypted.delete(decrypted.keys().next().value!);
  return p;
}

export function forgetDecrypted(): void {
  decrypted.clear();
}
