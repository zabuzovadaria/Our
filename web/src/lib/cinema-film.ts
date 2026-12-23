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
  const data = await api<{ films: CinemaFilmItem[]; shared?: boolean }>('GET', '/api/cinema/films');
  return { films: data.films, shared: !!data.shared };
}

const CHUNK = 4 * 1024 * 1024;

async function apiJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'X-Our': '1' };
  const init: RequestInit = { method, credentials: 'same-origin', headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(0, 'network', 'Нет сети');
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    throw new ApiError(res.status, data?.error ?? 'server', data?.message ?? 'Что-то пошло не так');
  }
  return res.json() as Promise<T>;
}

function uploadChunk(id: string, start: number, end: number, total: number, blob: Blob): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PATCH', `/api/cinema/films/${id}`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Our', '1');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let data: { error?: string; message?: string } | null = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // не JSON
      }
      reject(new ApiError(xhr.status, data?.error ?? 'server', data?.message ?? 'Что-то пошло не так'));
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', 'Нет сети'));
    xhr.send(blob);
  });
}

/** Загружает видео на сервер парами; возвращает id для комнаты кино. */
export async function uploadCinemaFilm(file: File, onProgress?: Progress): Promise<string> {
  const id = crypto.randomUUID();
  const mime = file.type || 'application/octet-stream';
  await apiJson('POST', '/api/cinema/films', {
    id,
    name: file.name,
    size: file.size,
    mime,
  });
  const total = file.size;
  let offset = 0;
  while (offset < total) {
    const end = Math.min(total - 1, offset + CHUNK - 1);
    const slice = file.slice(offset, end + 1);
    let tries = 0;
    for (;;) {
      try {
        await uploadChunk(id, offset, end, total, slice);
        break;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'film_offset' && tries < 3) {
          tries++;
          continue;
        }
        throw e;
      }
    }
    offset = end + 1;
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
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 45_000);
  try {
    const h: Record<string, string> = { 'X-Our': '1' };
    const res = await fetch(`/api/cinema/films/${filmId}/play`, {
      method: 'GET',
      credentials: 'same-origin',
      headers: h,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
      throw new ApiError(res.status, data?.error ?? 'server', data?.message ?? 'Не удалось открыть фильм');
    }
    const { src } = (await res.json()) as { src: string };
    const probe = await fetch(src, {
      method: 'GET',
      credentials: 'omit',
      headers: { Range: 'bytes=0-1', 'X-Our': '1' },
      signal: ctrl.signal,
    });
    if (!probe.ok) {
      const data = (await probe.json().catch(() => null)) as { error?: string; message?: string } | null;
      throw new ApiError(
        probe.status,
        data?.error ?? 'film_gone',
        data?.message ?? 'Фильм недоступен на этом устройстве. Обновите страницу или откройте кино заново.',
      );
    }
    return src;
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      throw new ApiError(0, 'timeout', 'Сервер долго не отвечает. Проверьте сеть');
    }
    throw e;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Удаляет файл фильма с сервера (только для вашей пары). */
export async function deleteCinemaFilm(filmId: string): Promise<void> {
  await api('DELETE', `/api/cinema/films/${filmId}`);
}