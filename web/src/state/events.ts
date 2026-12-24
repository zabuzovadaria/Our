// Разводит события сервера по частям приложения и следит за сетью и видимостью экрана.
import type { ServerEvent } from '../../../shared/types.ts';
import { unlockAudio } from '../lib/feedback.ts';
import { nativeApp, isNativeApp } from '../lib/native.ts';
import { socket } from '../lib/socket.ts';
import { removeCustomWallpaper } from '../lib/wallpapers.ts';
import { handleCallEvent, resetCall, reviveMedia, syncCallOnHello, useCall } from './call.ts';
import { acknowledge, handleChatEvent, loadChat, resetChat, setHeartHandler, syncChat, useChat } from './chat.ts';
import { handleCinemaEvent, holdCinema, releaseCinemaHold, resetCinema, syncCinemaOnHello } from './cinema.ts';
import { receiveHeart, receivePulse } from './hearts.ts';
import { forgetDecrypted } from './media.ts';
import { onEnter, onReset, refreshMe, resetLocal } from './session.ts';
import { type Tab, app, setApp, useApp } from './store.ts';
import { closeViewer, useViewer } from './viewer.ts';

let typingTimer = 0;

function reportVisibility(): void {
  socket.send({ t: 'visibility', visible: document.visibilityState === 'visible' });
}

function handle(ev: ServerEvent): void {
  if (socket.open && !app().connected) setApp({ connected: true });
  switch (ev.t) {
    case 'hello': {
      const partner = app().partner;
      setApp({
        partnerOnline: ev.partnerOnline,
        links: ev.links,
        partner: partner ? { ...partner, lastSeen: ev.partnerLastSeen } : partner,
      });
      reportVisibility();
      syncCallOnHello(ev);
      void syncCinemaOnHello(ev);
      if (useChat.getState().loaded) void syncChat();
      return;
    }
    case 'message:new':
    case 'message:edited':
    case 'message:deleted':
    case 'message:reacted':
    case 'message:status':
    case 'history:cleared':
      void handleChatEvent(ev);
      if (ev.t === 'message:new') setApp({ partnerTyping: false });
      return;
    case 'typing':
      setApp({ partnerTyping: ev.on });
      clearTimeout(typingTimer);
      // «печатает…» гаснет само, если партнёр замолчал.
      if (ev.on) typingTimer = window.setTimeout(() => setApp({ partnerTyping: false }), 6000);
      return;
    case 'presence': {
      const partner = app().partner;
      setApp({
        partnerOnline: ev.online,
        partnerTyping: ev.online ? app().partnerTyping : false,
        partner: partner && ev.lastSeen ? { ...partner, lastSeen: ev.lastSeen } : partner,
      });
      if (!ev.online) void holdCinema();
      else releaseCinemaHold();
      return;
    }
    case 'heart:pulse':
      receivePulse(ev.on);
      return;
    case 'call:incoming':
    case 'call:accepted':
    case 'call:ended':
    case 'call:signal':
      handleCallEvent(ev);
      return;
    case 'cinema:invite':
    case 'cinema:accepted':
    case 'cinema:declined':
    case 'cinema:state':
    case 'cinema:countdown':
    case 'cinema:left':
    case 'cinema:closed':
      void handleCinemaEvent(ev);
      return;
    case 'pair:joined':
      void refreshMe();
      return;
    case 'pair:dissolved':
      void resetLocal('Пара разорвана. Переписка и записи удалены с сервера.');
      return;
    case 'profile': {
      const s = app();
      if (ev.user.id === s.me?.id) setApp({ me: ev.user });
      else if (s.partner) setApp({ partner: { ...ev.user, lastSeen: ev.user.lastSeen ?? s.partner.lastSeen } });
      return;
    }
    case 'link:request':
      if (!app().links.some((l) => l.id === ev.request.id)) setApp({ links: [...app().links, ev.request] });
      return;
    case 'link:closed':
      setApp({ links: app().links.filter((l) => l.id !== ev.id) });
      return;
    case 'session:revoked':
      void resetLocal('Вход на этом телефоне завершён.');
      return;
  }
}

/** Куда ведёт нажатие на уведомление: /?go=chat, /?go=call, /?go=cinema */
export function followLink(url: string): void {
  let go: string | null = null;
  try {
    go = new URL(url, location.origin).searchParams.get('go');
  } catch {
    return;
  }
  const tab: Tab | null = go === 'cinema' ? 'cinema' : go === 'chat' || go === 'call' ? 'chat' : null;
  if (tab) setApp({ tab, settingsPage: null, cinemaChat: false });
}

export function initEvents(): void {
  socket.on(handle);
  socket.onStatus((open) => {
    setApp({ connected: open });
    if (!open) {
      setApp({ partnerTyping: false });
      receivePulse(false);
      void holdCinema();
    } else releaseCinemaHold();
  });

  useViewer.subscribe((s) => { if (!s.items.length) acknowledge(); });
  useCall.subscribe((s, prev) => {
    if (s.phase !== prev.phase || s.minimized !== prev.minimized) acknowledge();
    if (s.reconnecting && !prev.reconnecting) void holdCinema();
    if (!s.reconnecting && prev.reconnecting && socket.open) releaseCinemaHold();
  });

  setHeartHandler(receiveHeart);
  onEnter(() => {
    nativeApp()?.setLoggedIn?.(true);
    if (app().partner) void loadChat();
  });
  onReset(() => {
    nativeApp()?.setLoggedIn?.(false);
    resetChat();
    forgetDecrypted();
    void removeCustomWallpaper();
    closeViewer();
    resetCall();
    resetCinema();
  });

  const backToApp = () => {
    if (document.visibilityState !== 'visible') return;
    socket.nudge();
    acknowledge();
    void reviveMedia();
  };
  document.addEventListener('visibilitychange', () => {
    reportVisibility();
    backToApp();
  });
  // Возврат из другого приложения или с экрана блокировки: телефон не всегда шлёт visibilitychange.
  window.addEventListener('pageshow', backToApp);
  window.addEventListener('focus', backToApp);
  window.addEventListener('online', () => socket.nudge());
  // В WebView Android «offline» часто ложный при рабочей сети — не рвём сокет.
  window.addEventListener('offline', () => {
    if (isNativeApp()) socket.nudge();
    else socket.drop();
  });
  // Подстраховка: флаг connected не должен расходиться с реальным сокетом.
  window.setInterval(() => {
    if (socket.open && !app().connected) setApp({ connected: true });
    else if (!socket.open && app().connected && socket.reconnecting) setApp({ connected: false });
  }, 2000);
  const prime = () => unlockAudio();
  window.addEventListener('pointerdown', prime, { passive: true });
  window.addEventListener('touchstart', prime, { passive: true });
  window.addEventListener('click', prime, { passive: true });

  // Чат оказался на экране: отмечаем сообщения прочитанными.
  useApp.subscribe((s, prev) => {
    if (s.tab !== prev.tab || s.cinemaChat !== prev.cinemaChat || s.phase !== prev.phase || s.links !== prev.links) acknowledge();
  });

  navigator.serviceWorker?.addEventListener('message', (e: MessageEvent) => {
    const data = e.data as { type?: string; url?: string } | null;
    if (data?.type === 'navigate' && data.url) followLink(data.url);
  });
  if (location.search.includes('go=')) {
    followLink(location.href);
    history.replaceState(null, '', location.pathname);
  }
  (window as Window & { __followNativeGo?: (url: string) => void }).__followNativeGo = followLink;
}
