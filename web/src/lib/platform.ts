import { nativeApp } from './native.ts';

const ua = navigator.userAgent;

export const isIOS =
  /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/i.test(ua);

/** Приложение запущено с иконки, без панели браузера. */
export const isStandalone = (): boolean =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Вибрация есть у сайта на Android и у оболочки приложения. На iPhone её нет. */
export const canVibrate = (): boolean => {
  if (nativeApp()?.vibrate) return true;
  if ((window as Window & { __MEZHDU_ANDROID?: boolean }).__MEZHDU_ANDROID) return true;
  if ((window as Window & { __mezhduVibrate?: (p: number | number[]) => boolean }).__mezhduVibrate) return true;
  return isAndroid && typeof navigator.vibrate === 'function';
};

export const pushSupported = (): boolean =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ——— Экран не гаснет, пока идёт звонок или фильм ———

let lock: WakeLockSentinel | null = null;
let wanted = false;

async function acquire(): Promise<void> {
  if (!wanted || lock || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => {
      lock = null;
    });
  } catch {
    // телефон в режиме экономии или запрос отклонён: экран погаснет как обычно
  }
}

export function keepScreenOn(on: boolean): void {
  if (wanted === on) return;
  wanted = on;
  nativeApp()?.keepScreenOn?.(on);
  if (on) void acquire();
  else {
    void lock?.release();
    lock = null;
  }
}

document.addEventListener('visibilitychange', () => void acquire());
