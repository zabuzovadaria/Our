import { ApiError, api } from './api.ts';

export type Progress = (frac: number) => void;

export type CinemaFilmItem = {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
  own?: boolean;
  uploader?: string;
};

export type CinemaFilmList = {
  films: CinemaFilmItem[];
  shared: boolean;
};

/** Готовые фильмы на сервере. Пока shared — видны загрузки всех аккаунтов. */
export async function listCinemaFilms(): Promise<CinemaFilmList> {
  const data = await request<{ films: CinemaFilmItem[]; shared?: boolean }>('/api/cinema/films', 'GET');
  return { films: data.films, shared: !!data.shared };
}

const CHUNK = 8 * 1024 * 1024;

async function request<T>(path: string, method: 'GET' | 'POST' | 'PATCH', body?: Blob | string, range?: string): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), method === 'PATCH' ? 120_000 : 20_000);
  try {
    const headers: Record<string, string> = { 'X-Our': '1' };
    if (body) headers['Content-Type'] = range ? 'application/octet-stream' : 'application/json';
    if (range) headers['Content-Range'] = range;
    const res = await fetch(path, { method, headers, body, signal: controller.signal, credentials: 'same-origin' });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new ApiError(res.status, err?.error ?? 'server', err?.message ?? 'Не удалось получить ответ сервера');
    }
    return await res.json() as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (controller.signal.aborted) throw new ApiError(0, 'timeout', 'Сервер долго не отвечает');
    throw new ApiError(0, 'network', 'Связь прервалась. Проверьте подключение');
  } finally {
    clearTimeout(timer);
  }
}

function temporary(e: unknown): boolean {
  return e instanceof ApiError && (e.offline || e.status >= 500 || e.status === 408 || e.code === 'film_offset');
}

interface UploadState { received: number; ready: boolean }

/** При потере ответа продолжаем со смещения, подтверждённого сервером. */
export async function uploadCinemaFilm(file: File, onProgress?: Progress): Promise<string> {
  const total = file.size;
  if (!total) throw new ApiError(400, 'empty', 'Файл пуст. Выберите другой фильм');
  if (total > 8 * 1024 ** 3) throw new ApiError(400, 'too_large', 'Выберите фильм размером до 8 ГБ');
  const id = crypto.randomUUID();
  const path = `/api/cinema/films/${id}`;
  const meta = JSON.stringify({ id, name: file.name, chunkSize: CHUNK, size: total, mime: file.type || 'application/octet-stream' });
  const result = await request<{ chunkSize: number }>('/api/cinema/films', 'POST', meta);
  let chunk = Number.isSafeInteger(result.chunkSize) && result.chunkSize > 0 ? Math.min(CHUNK, result.chunkSize) : CHUNK;
  let offset = 0;
  let failures = 0;
  while (offset < total) {
    const end = Math.min(total, offset + chunk);
    const started = performance.now();
    let next: UploadState;
    try {
      next = await request<UploadState>(path, 'PATCH', file.slice(offset, end), `bytes ${offset}-${end - 1}/${total}`);
    } catch (e) {
      // Прокси перед сервером может ограничивать размер одного запроса.
      if (e instanceof ApiError && e.status === 413) {
        if (end - offset <= 256 * 1024) throw new ApiError(413, 'chunk_limit', 'Сервер отклонил даже маленькую часть фильма');
        chunk = Math.max(256 * 1024, Math.floor((end - offset) / 2));
        continue;
      }
      if (!temporary(e) || ++failures > 4) throw e;
      await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** (failures - 1)));
      try {
        next = await request<UploadState>(path + '/meta', 'GET');
      } catch (probe) {
        if (temporary(probe)) continue;
        throw probe;
      }
      if (!next.ready && (next.received === undefined || next.received === offset)) continue;
    }
    const received = next.ready ? total : next.received;
    if (!Number.isSafeInteger(received) || received <= offset || received > end || (received === total && !next.ready)) {
      throw new ApiError(409, 'bad_offset', 'Сервер не подтвердил загрузку фильма');
    }
    // На медленных соединениях оставляем запас до таймаута запроса.
    if (!failures && performance.now() - started > 30_000 && chunk > 1024 * 1024) chunk = Math.floor(chunk / 2);
    failures = 0;
    offset = received;
    onProgress?.(offset / total);
  }
  return id;
}

export function cinemaFilmStreamUrl(filmId: string): string {
  return `/api/cinema/films/${filmId}/stream`;
}

/** Id файла из комнаты: партнёр должен открыть тот же поток, даже если в состоянии осталась только ссылка. */
export function cinemaFilmIdFromRoom(room: { url?: string; link?: { source?: string; filmId?: string } } | null | undefined): string | null {
  if (!room) return null;
  if (room.link?.source === 'file' && room.link.filmId) return room.link.filmId;
  const m = /\/api\/cinema\/films\/([0-9a-f-]{36})\//i.exec(room.url ?? '');
  return m?.[1] ?? null;
}

/** Ссылка с подписью: в WebView <video> не всегда шлёт cookies на Range-запросы. */
export async function cinemaFilmPlaySrc(filmId: string): Promise<string> {
  const direct = cinemaFilmStreamUrl(filmId);
  try {
    const { src } = await request<{ src: string }>(`/api/cinema/films/${filmId}/play`, 'GET');
    return src?.startsWith(direct + '?') ? src : direct;
  } catch (e) {
    // Обычный браузер авторизуется сессионной cookie и без отдельного билета.
    if (temporary(e) || (e instanceof ApiError && e.status === 404)) return direct;
    throw e;
  }
}

/** Удаляет файл фильма с сервера (только для вашей пары). */
export async function deleteCinemaFilm(filmId: string): Promise<void> {
  await api('DELETE', `/api/cinema/films/${filmId}`);
}
