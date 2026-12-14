// Проигрывание голосовых и кружков. Одновременно играет только одно.
import { create } from 'zustand';
import { useCall } from './call.ts';
import { markListened } from './chat.ts';
import { loadDecrypted } from './media.ts';
import { toast } from './store.ts';

interface PlayerState {
  /** id сообщения, которое сейчас в плеере */
  id: string | null;
  playing: boolean;
  loading: boolean;
  /** секунды */
  pos: number;
  rate: number;
}

export const RATES = [1, 1.5, 2];

export const usePlayer = create<PlayerState>(() => ({ id: null, playing: false, loading: false, pos: 0, rate: 1 }));
const get = usePlayer.getState;
const set = usePlayer.setState;

let audio: HTMLAudioElement | null = null;
let url: string | null = null;
/** Останавливает кружок, который сейчас играет в своём <video>. */
let stopVideo: (() => void) | null = null;

function element(): HTMLAudioElement {
  if (audio) return audio;
  const el = new Audio();
  el.preload = 'auto';
  el.addEventListener('timeupdate', () => set({ pos: el.currentTime }));
  el.addEventListener('pause', () => set({ playing: false }));
  el.addEventListener('play', () => set({ playing: true }));
  el.addEventListener('ended', () => {
    const id = get().id;
    // Точка «не прослушано» гаснет только здесь: запись дослушана до конца.
    if (id) markListened(id);
    set({ playing: false, pos: 0 });
    el.currentTime = 0;
  });
  audio = el;
  return el;
}

function release(): void {
  if (url) URL.revokeObjectURL(url);
  url = null;
}

export function stopPlayback(): void {
  stopVideo?.();
  stopVideo = null;
  if (audio && !audio.paused) audio.pause();
}

export interface VoiceRef {
  id: string;
  media: string;
  mime: string;
}

export async function toggleVoice(v: VoiceRef): Promise<void> {
  const el = element();
  const s = get();
  if (s.id === v.id && url) {
    if (el.paused) {
      stopVideo?.();
      stopVideo = null;
      await el.play().catch(() => {});
    } else el.pause();
    return;
  }
  if (s.loading) return;
  stopPlayback();
  set({ id: v.id, loading: true, playing: false, pos: 0 });
  try {
    const blob = await loadDecrypted(v.media, v.mime);
    if (get().id !== v.id) return;
    release();
    url = URL.createObjectURL(blob);
    el.src = url;
    el.playbackRate = get().rate;
    set({ loading: false });
    await el.play();
  } catch {
    if (get().id === v.id) set({ id: null, loading: false, playing: false });
    toast('Не удалось открыть запись');
  }
}

/** Перемотка нажатием по дорожке. frac от 0 до 1, dur — длительность из сообщения. */
export function seekVoice(id: string, frac: number, dur: number): void {
  if (get().id !== id || !audio || !url) return;
  // У записи с телефона длительность в файле бывает не указана, поэтому берём её из сообщения.
  const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : dur;
  const t = Math.min(total - 0.05, Math.max(0, frac * total));
  audio.currentTime = t;
  set({ pos: t });
}

export function cycleRate(): void {
  const rate = RATES[(RATES.indexOf(get().rate) + 1) % RATES.length]!;
  set({ rate });
  if (audio) audio.playbackRate = rate;
}

/** Кружок начал играть: голосовое и предыдущий кружок останавливаются. */
export function claimPlayback(stop: () => void): void {
  if (stopVideo && stopVideo !== stop) stopVideo();
  if (audio && !audio.paused) audio.pause();
  stopVideo = stop;
}

export function releasePlayback(stop: () => void): void {
  if (stopVideo === stop) stopVideo = null;
}

export function resetPlayer(): void {
  stopPlayback();
  if (audio) audio.removeAttribute('src');
  release();
  set({ id: null, playing: false, loading: false, pos: 0 });
}

// Начался звонок: прослушивание останавливается.
useCall.subscribe((s, prev) => {
  if (s.phase !== 'idle' && prev.phase === 'idle') stopPlayback();
});
