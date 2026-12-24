/** Полный экран кино: свой, не системный. Иначе плеер закрывает окно собеседника. */

import { nativeApp } from '../../lib/native.ts';

type Listener = () => void;

let on = false;
const listeners = new Set<Listener>();

const notify = (): void => listeners.forEach((fn) => fn());

function setLandscape(lock: boolean): void {
  nativeApp()?.setLandscape?.(lock);
  if (!lock) {
    try {
      screen.orientation?.unlock();
    } catch {
      // браузер не дал повернуть
    }
    return;
  }
  void screen.orientation?.lock?.('landscape-primary').catch(() => {
    void screen.orientation?.lock?.('landscape').catch(() => {});
  });
}

export const cinemaFull = (): boolean => on;

export function setCinemaFull(next: boolean): void {
  if (on === next) return;
  on = next;
  document.documentElement.classList.toggle('cinema-full', next);
  setLandscape(next);
  notify();
}

export function toggleCinemaFull(): void {
  setCinemaFull(!on);
}

export function exitCinemaFull(): void {
  setCinemaFull(false);
}

export function subscribeCinemaFull(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Системный полный экран ролика закрыл бы звонок. Вместо него открываем свой. */
export function watchCinemaFullscreen(): () => void {
  const onFs = () => {
    const el = document.fullscreenElement;
    if (!el) return;
    void document.exitFullscreen?.().catch(() => {});
    setCinemaFull(true);
  };
  const w = window as Window & {
    __enterCinemaFull?: () => void;
    __exitCinemaFull?: () => void;
    __cinemaFullOn?: () => boolean;
  };
  w.__enterCinemaFull = () => setCinemaFull(true);
  w.__exitCinemaFull = () => exitCinemaFull();
  w.__cinemaFullOn = () => on;
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && on) exitCinemaFull();
  };
  document.addEventListener('keydown', onKey);
  document.addEventListener('fullscreenchange', onFs);
  return () => {
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('fullscreenchange', onFs);
    setCinemaFull(false);
  };
}