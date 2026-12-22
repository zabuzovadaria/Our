/** Полный экран кино: свой, не системный. Иначе плеер закрывает окно собеседника. */

type Listener = () => void;

let on = false;
const listeners = new Set<Listener>();

const notify = (): void => listeners.forEach((fn) => fn());

export const cinemaFull = (): boolean => on;

export function setCinemaFull(next: boolean): void {
  if (on === next) return;
  on = next;
  document.documentElement.classList.toggle('cinema-full', next);
  if (next) {
    try {
      history.pushState({ cinemaFull: true }, '');
    } catch {
      // история недоступна: выйти можно кнопкой на экране
    }
  }
  notify();
}

export function toggleCinemaFull(): void {
  if (on) exitCinemaFull();
  else setCinemaFull(true);
}

export function exitCinemaFull(): void {
  if (!on) return;
  if (history.state && (history.state as { cinemaFull?: boolean }).cinemaFull) {
    history.back();
    return;
  }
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
  const onPop = () => {
    if (on) setCinemaFull(false);
  };
  const w = window as Window & {
    __enterCinemaFull?: () => void;
    __exitCinemaFull?: () => void;
    __cinemaFullOn?: () => boolean;
  };
  w.__enterCinemaFull = () => setCinemaFull(true);
  w.__exitCinemaFull = () => setCinemaFull(false);
  w.__cinemaFullOn = () => on;
  document.addEventListener('fullscreenchange', onFs);
  window.addEventListener('popstate', onPop);
  return () => {
    document.removeEventListener('fullscreenchange', onFs);
    window.removeEventListener('popstate', onPop);
    setCinemaFull(false);
  };
}
