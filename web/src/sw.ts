/// <reference lib="webworker" />
// Service worker: держит оболочку приложения для запуска без сети и показывает уведомления.
// Переписку, записи и ответы сервера он не кэширует.
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;

void self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//, /^\/ws/] }));

interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  renotify?: boolean;
  vibrate?: number[];
}

self.addEventListener('push', (event) => {
  let p: PushPayload = { title: 'Между нами', body: 'Новое сообщение', tag: 'chat', url: '/?go=chat' };
  try {
    if (event.data) p = { ...p, ...(event.data.json() as Partial<PushPayload>) };
  } catch {
    // пришло что-то не наше: покажем общий текст
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // Приложение на экране: оно само покажет событие, второе уведомление не нужно.
      // iPhone требует показывать уведомление на каждый пуш, поэтому там показываем всегда.
      const ios = /iPhone|iPad|iPod/.test(self.navigator.userAgent);
      if (!ios && windows.some((w) => w.visibilityState === 'visible')) return;
      const options: NotificationOptions & { renotify?: boolean; vibrate?: number[] } = {
        body: p.body,
        tag: p.tag,
        renotify: p.renotify ?? false,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        data: { url: p.url },
        ...(p.vibrate ? { vibrate: p.vibrate } : {}),
      };
      await self.registration.showNotification(p.title, options);
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string } | null)?.url ?? '/';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows[0];
      if (open) {
        await open.focus().catch(() => {});
        open.postMessage({ type: 'navigate', url });
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
