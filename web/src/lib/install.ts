// Установка на экран телефона. Android даёт свою кнопку, на iPhone это делает человек через «Поделиться».
import { useSyncExternalStore } from 'react';
import { isNativeApp } from './native.ts';
import { isIOS, isStandalone } from './platform.ts';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = isStandalone();
const listeners = new Set<() => void>();
const notify = (): void => listeners.forEach((fn) => fn());

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e as InstallPromptEvent;
  notify();
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  installed = true;
  notify();
});

export type InstallState =
  | 'installed'
  /** можно установить одной кнопкой */
  | 'prompt'
  /** iPhone: показать, как добавить через «Поделиться» */
  | 'ios'
  /** браузер кнопки не дал: подсказать про меню браузера */
  | 'manual';

function current(): InstallState {
  if (isNativeApp() || installed || isStandalone()) return 'installed';
  if (deferred) return 'prompt';
  return isIOS ? 'ios' : 'manual';
}

export function useInstallState(): InstallState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    current,
  );
}

export async function promptInstall(): Promise<boolean> {
  const ev = deferred;
  if (!ev) return false;
  await ev.prompt();
  const { outcome } = await ev.userChoice;
  deferred = null;
  notify();
  return outcome === 'accepted';
}
