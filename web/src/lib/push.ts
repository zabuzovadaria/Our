// Подписка телефона на уведомления.
import { api } from './api.ts';
import { fromB64Url, toB64Url } from './b64.ts';
import { nativeApp } from './native.ts';
import { isAndroid, isIOS, isStandalone, pushSupported } from './platform.ts';

export type PushState =
  /** браузер не умеет */
  | 'unsupported'
  /** iPhone: сначала нужно добавить приложение на экран «Домой» */
  | 'need-install'
  /** человек запретил уведомления в телефоне */
  | 'denied'
  | 'off'
  | 'on';

const OFF_KEY = 'our.pushOff';

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ?? null;
}

export async function pushState(): Promise<PushState> {
  const native = nativeApp();
  if (native?.notificationsOn) {
    if (native.notificationsDenied?.()) return 'denied';
    return native.notificationsOn() ? 'on' : 'off';
  }
  if (isIOS && !isStandalone()) return 'need-install';
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  return sub ? 'on' : 'off';
}

async function register(sub: PushSubscription): Promise<void> {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh ?? toB64Url(sub.getKey('p256dh')!);
  const auth = json.keys?.auth ?? toB64Url(sub.getKey('auth')!);
  await api('POST', '/api/push/subscribe', {
    endpoint: sub.endpoint,
    p256dh,
    auth,
    platform: isIOS ? 'ios' : isAndroid ? 'android' : 'desktop',
  });
}

/** Спрашивает разрешение у телефона и подписывает его. Вызывать только по нажатию. */
export async function enablePush(vapidPublicKey: string): Promise<PushState> {
  const native = nativeApp();
  if (native?.requestNotifications) {
    native.setNotifyEnabled?.(true);
    native.requestNotifications();
    localStorage.removeItem(OFF_KEY);
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (native.notificationsOn?.()) return 'on';
      if (native.notificationsDenied?.()) return 'denied';
    }
    return (await pushState()) ?? 'off';
  }
  const before = await pushState();
  if (before === 'unsupported' || before === 'need-install' || before === 'denied') return before;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  if (!reg || !vapidPublicKey) return 'unsupported';
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: fromB64Url(vapidPublicKey),
    }));
  await register(sub);
  localStorage.removeItem(OFF_KEY);
  return 'on';
}

export async function disablePush(): Promise<void> {
  const native = nativeApp();
  if (native?.setNotifyEnabled) {
    native.setNotifyEnabled(false);
    localStorage.setItem(OFF_KEY, '1');
    return;
  }
  localStorage.setItem(OFF_KEY, '1');
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  await sub?.unsubscribe().catch(() => {});
  await api('POST', '/api/push/unsubscribe').catch(() => {});
}

/** При запуске: подписка могла смениться, сервер должен знать актуальную. */
export async function syncPush(): Promise<void> {
  if (nativeApp()) return;
  if (!pushSupported() || Notification.permission !== 'granted' || localStorage.getItem(OFF_KEY)) return;
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  if (sub) await register(sub).catch(() => {});
}

// ——— Мягкий вопрос после первого отправленного сообщения ———

const ASKED_KEY = 'our.pushAsked';
export const pushAsked = (): boolean => localStorage.getItem(ASKED_KEY) === '1';
export const rememberPushAsked = (): void => localStorage.setItem(ASKED_KEY, '1');
