// Комната кино. Ссылка и состояние плеера уходят закрытым блоком: сервер видит только, что в комнате что-то произошло.
import { create } from 'zustand';
import type { CinemaRoom, HelloEvent, ServerEvent } from '../../../shared/types.ts';
import { cinemaAad, openBlob, sealBlob } from '../lib/crypto.ts';
import { type CinemaFilmItem, cinemaFilmStreamUrl, uploadCinemaFilm } from '../lib/cinema-film.ts';
import { type CinemaSource, parseCinemaLink } from '../lib/links.ts';
import { socket } from '../lib/socket.ts';
import { inCall } from './call.ts';
import { sendText } from './chat.ts';
import { getKey, pairId } from './session.ts';
import { notifyCinema } from '../lib/notify.ts';
import { app, errorText, setApp, toast } from './store.ts';

export interface Room {
  url: string;
  link: CinemaSource;
  title: string | null;
  /** Кто открыл кино: он может закрыть его у обоих. Плеером управляют оба */
  host: string;
  /** Автопауза до готовности плеера указанного участника. */
  bufferingBy?: string;
  status: 'waiting' | 'playing' | 'paused';
  /** Секунда ролика на момент at (для YouTube) */
  t: number;
  /** Момент последнего события по часам сервера, мс */
  at: number;
}

interface CinemaStore {
  room: Room | null;
  /** Я в комнате: плеер открыт */
  joined: boolean;
  /** Приглашение от партнёра, на которое ещё нет ответа */
  invite: Room | null;
  partnerIn: boolean;
  /** Когда отсчёт дойдёт до нуля, по часам сервера */
  countdownAt: number | null;
  /** Показать «Созвониться и смотреть» */
  offerCall: boolean;
  /** Громкость фильма, 0…100 */
  filmVolume: number;
  /** Связь пропала: фильм стоит, пока соединение не вернётся */
  stalled: boolean;
  /** Текущая секунда своего плеера */
  liveT: number;
}

const empty: CinemaStore = {
  room: null,
  joined: false,
  invite: null,
  partnerIn: false,
  countdownAt: null,
  offerCall: false,
  filmVolume: 40,
  stalled: false,
  liveT: 0,
};

export const useCinema = create<CinemaStore>(() => empty);
const get = useCinema.getState;
const set = useCinema.setState;

export const COUNTDOWN_MS = 3600;

const aad = (): string => cinemaAad(pairId());
const seal = (v: unknown): Promise<string> => sealBlob(getKey(), v, aad());
const open = <T>(blob: string): Promise<T> => openBlob<T>(getKey(), blob, aad());

const partnerName = (): string => app().partner?.name ?? 'Партнёр';

/** Ссылки ВК/YouTube в коде остаются; в интерфейсе пока основной вход — свой файл. */
export const cinemaLinksEnabled = false;

export type UploadProgress = (frac: number) => void;

export function resetCinema(): void {
  set({ ...empty, filmVolume: app().settings.cinemaVolume });
  setApp({ cinemaChat: false });
}

export const notePlayerTime = (t: number): void => {
  if (Number.isFinite(t)) set({ liveT: Math.max(0, t) });
};

/** Обрыв связи: фильм встаёт на паузу у обоих, если успеваем сказать. */
export async function holdCinema(): Promise<void> {
  if (!get().joined || !get().room) {
    set({ stalled: true });
    return;
  }
  set({ stalled: true });
  const room = get().room!;
  if (room.status !== 'playing') return;
  const t = get().liveT || room.t;
  await pushRoom({ status: 'paused', t });
}

export function releaseCinemaHold(): void {
  if (get().stalled) set({ stalled: false });
}

/** Вставили ссылку: открываем комнату и зовём партнёра. */
export async function openLink(text: string): Promise<boolean> {
  const raw = text.trim();
  if (!raw) return false;
  const link = parseCinemaLink(raw);
  if (!link) {
    if (!/^https?:\/\/\S+$/i.test(raw) && !/^[\w-]+(\.[\w-]+)+\/\S*$/.test(raw)) {
      toast('Вставьте ссылку на видео ВК или YouTube');
      return false;
    }
    // Такую ссылку нельзя встроить: она уходит в чат обычным сообщением.
    await sendText(`${raw}\nОбщего плеера для этой ссылки нет. Её можно открыть каждому у себя.`);
    toast('Для этой ссылки общего плеера нет. Отправили её в чат');
    return false;
  }
  if (!socket.open) {
    toast('Нет связи. После подключения выберите фильм ещё раз');
    return false;
  }
  const { url, ...source } = link;
  const room: Room = {
    url,
    link: source,
    title: null,
    host: app().me!.id,
    status: 'waiting',
    t: source.source === 'youtube' ? source.start : 0,
    at: socket.serverNow(),
  };
  try {
    await socket.request({ t: 'cinema:set_link', blob: await seal(room) });
  } catch (e) {
    toast(errorText(e, 'Не удалось открыть кино'));
    return false;
  }
  set({ ...empty, room, joined: true, filmVolume: app().settings.cinemaVolume });
  return true;
}

async function openFilmRoom(filmId: string, title: string): Promise<boolean> {
  if (!socket.open) {
    toast('Нет связи. После подключения выберите фильм ещё раз');
    return false;
  }
  const owner = app().me?.id;
  if (!owner) return false;
  const url = cinemaFilmStreamUrl(filmId);
  const room: Room = {
    url,
    link: { source: 'file', filmId },
    title,
    host: owner,
    status: 'waiting',
    t: 0,
    at: socket.serverNow(),
  };
  try {
    await socket.request({ t: 'cinema:set_link', blob: await seal(room) });
  } catch (e) {
    toast(errorText(e, 'Не удалось открыть кино'));
    return false;
  }
  if (app().me?.id !== owner) return false;
  set({ ...empty, room, joined: true, filmVolume: app().settings.cinemaVolume });
  return true;
}

/** Уже загруженный на сервер фильм — снова открыть комнату без повторной загрузки. */
export async function openSavedFilm(film: Pick<CinemaFilmItem, 'id' | 'name'>): Promise<boolean> {
  const title = film.name.replace(/\.[^.]+$/, '') || film.name;
  return openFilmRoom(film.id, title);
}

/** Выбрали видео с телефона: грузим на сервер и открываем комнату. */
export async function openFilm(file: File, onProgress?: UploadProgress): Promise<boolean> {
  if (!/^video\//i.test(file.type) && !/\.(mp4|webm|mov|mkv|m4v)$/i.test(file.name)) {
    toast('Нужен видеофайл: MP4, WebM, MOV или MKV');
    return false;
  }
  if (!socket.open) {
    toast('Нет связи. После подключения выберите фильм ещё раз');
    return false;
  }
  const owner = app().me?.id;
  const currentRoom = get().room?.url;
  let filmId: string;
  try {
    filmId = await uploadCinemaFilm(file, onProgress);
  } catch (e) {
    toast(errorText(e, 'Не удалось загрузить фильм'));
    return false;
  }
  if (!owner || app().me?.id !== owner) return false;
  if (!socket.open || currentRoom !== get().room?.url || app().tab !== 'cinema') {
    toast('Фильм загружен. Выберите его в библиотеке, чтобы начать просмотр');
    return false;
  }
  const title = file.name.replace(/\.[^.]+$/, '') || file.name;
  return openFilmRoom(filmId, title);
}

export async function acceptInvite(): Promise<void> {
  try {
    const res = await socket.request<{ room: CinemaRoom }>({ t: 'cinema:accept' });
    const room = await open<Room>(res.room.blob);
    const partnerIn = res.room.members.some((id) => id !== app().me?.id);
    set({ room, joined: true, invite: null, partnerIn, filmVolume: app().settings.cinemaVolume });
    setApp({ tab: 'cinema', settingsPage: null });
    // Звонка ещё нет: предлагаем созвониться. Идущий звонок не трогаем.
    if (!inCall() && app().settings.cinemaOfferCall) set({ offerCall: true });
  } catch (e) {
    set({ invite: null });
    toast(errorText(e, 'Кино уже закрыто'));
  }
}

export function declineInvite(): void {
  socket.send({ t: 'cinema:decline' });
  set({ invite: null });
}

export const dismissOfferCall = (): void => set({ offerCall: false });

/** Любой из двоих меняет состояние: play, пауза, перемотка. Последнее действие — общее. */
export async function pushRoom(patch: Partial<Room>): Promise<void> {
  const room = get().room;
  if (!room || !get().joined) return;
  const next: Room = { ...room, bufferingBy: undefined, ...patch, at: patch.at ?? Math.max(room.at + 1, socket.serverNow()) };
  set({ room: next, liveT: typeof patch.t === 'number' ? patch.t : get().liveT });
  if (!socket.open) return;
  const blob = await seal(next);
  // Пока шло шифрование, человек мог перемотать ещё раз или открыть другой фильм.
  if (get().joined && get().room === next) socket.send({ t: 'cinema:state', blob });
}

/** «Начать вместе» и «Синхронизировать»: у обоих идёт отсчёт 3…2…1. */
export async function startCountdown(): Promise<void> {
  if (!socket.open) {
    toast('Нет сети');
    return;
  }
  const startAt = socket.serverNow() + COUNTDOWN_MS;
  set({ countdownAt: startAt });
  socket.send({ t: 'cinema:countdown', blob: await seal({ startAt }) });
}

export const clearCountdown = (): void => set({ countdownAt: null });

/** Ведущий закрывает кино у обоих. Второй человек просто выходит из комнаты. */
export function leaveCinema(close: boolean): void {
  socket.send({ t: 'cinema:leave', close });
  if (close) resetCinema();
  else set({ joined: false, countdownAt: null, offerCall: false });
  setApp({ cinemaChat: false });
}

export const setFilmVolume = (v: number): void => set({ filmVolume: Math.round(Math.min(100, Math.max(0, v))) });

export async function handleCinemaEvent(ev: ServerEvent): Promise<void> {
  const me = app().me?.id;
  try {
    switch (ev.t) {
      case 'cinema:invite': {
        const room = await open<Room>(ev.room.blob);
        // Ссылку вставили с другого моего телефона: комната есть, но плеер здесь не открываем.
        if (ev.room.setBy === me) {
          const cur = get();
          set({ ...empty, room, joined: cur.joined, filmVolume: cur.filmVolume });
          return;
        }
        else {
          set({ ...empty, room, invite: room, partnerIn: true, filmVolume: get().filmVolume });
          notifyCinema(app().partner?.name ?? 'Партнёр');
        }
        return;
      }
      case 'cinema:state': {
        const room = await open<Room>(ev.blob);
        const cur = get().room;
        if (!cur || cur.url !== room.url || room.at < cur.at) return;
        set({ room, invite: get().invite ? room : null, liveT: room.t });
        return;
      }
      case 'cinema:countdown': {
        const { startAt } = await open<{ startAt: number }>(ev.blob);
        if (get().joined) set({ countdownAt: startAt });
        return;
      }
      case 'cinema:accepted':
        set({ partnerIn: true });
        return;
      case 'cinema:declined':
        if (get().joined) toast(`${partnerName()}: не сейчас`);
        return;
      case 'cinema:left':
        set({ partnerIn: false });
        if (get().joined) toast(`${partnerName()} больше не в кино`);
        return;
      case 'cinema:closed': {
        const was = get().joined;
        resetCinema();
        if (was) toast('Кино закрыто');
        return;
      }
    }
  } catch {
    // Блок не расшифровался: он не от нашей пары. Комнату не открываем.
  }
}

/** После переподключения сверяемся с сервером: комната могла закрыться или появиться. */
export async function syncCinemaOnHello(hello: HelloEvent): Promise<void> {
  const me = app().me?.id;
  const remote = hello.cinema;
  if (!remote) {
    if (get().room) resetCinema();
    return;
  }
  try {
    const room = await open<Room>(remote.blob);
    const amIn = !!me && remote.members.includes(me);
    const partnerIn = remote.members.some((id) => id !== me);
    const cur = get();
    set({
      room: cur.room?.url === room.url && cur.room.at > room.at ? cur.room : room,
      joined: amIn,
      partnerIn,
      invite: !amIn && remote.setBy !== me && (cur.room?.url !== room.url || cur.invite) ? room : null,
      filmVolume: cur.room ? cur.filmVolume : app().settings.cinemaVolume,
    });
  } catch {
    // см. выше
  }
}
