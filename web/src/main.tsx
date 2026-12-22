import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import './styles/onboarding.css';
import './styles/chat.css';
import './styles/call.css';
import './styles/cinema.css';
import './styles/settings.css';
import './styles/attach.css';
import './styles/wallpapers.css';
import './styles/motion.css';
import { isNativeApp } from './lib/native.ts';
import { syncPush } from './lib/push.ts';
import { bindViewport } from './lib/viewport.ts';
import { loadWallpaper } from './lib/wallpapers.ts';
import { initEvents } from './state/events.ts';
import { boot, onEnter } from './state/session.ts';
import { loadStickers } from './state/stickers.ts';
import { App } from './ui/App.tsx';

bindViewport();
initEvents();
onEnter(() => {
  void loadStickers();
  void syncPush();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

void loadWallpaper();
void boot();

// Service worker нужен для запуска без сети и уведомлений. В разработке он мешал бы обновлять страницу.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
  });
  // Новая версия заняла место старой: при следующем открытии приложение уже свежее.
  let reloaded = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // В APK перезагрузка сбрасывает вход и выглядит как «само перезапускается».
    if (isNativeApp()) return;
    if (!hadController || reloaded || document.visibilityState === 'visible') return;
    reloaded = true;
    location.reload();
  });
}
