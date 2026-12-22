// Уведомление на Android-оболочке. Текста переписки в нём нет: только кто написал и что пришло.
import { nativeApp } from './native.ts';
import { app } from '../state/store.ts';

const BODY: Record<string, string> = {
  text: 'Новое сообщение',
  sticker: 'Стикер',
  voice: 'Голосовое',
  video_note: 'Кружок',
  photo: 'Фото',
  video: 'Видео',
  file: 'Файл',
  heart: 'Сердечко',
};

function hidden(): boolean {
  return document.visibilityState !== 'visible';
}

function show(title: string, body: string, tag: string, url: string, vibrate: number[] | null): void {
  const native = nativeApp();
  if (!native?.notify || !hidden()) return;
  native.notify(title, body, tag, url, vibrate ? JSON.stringify(vibrate) : '');
}

export function notifyMessage(kind: string, senderName: string): void {
  const s = app().settings;
  if (kind === 'heart') {
    if (!s.notifyHearts) return;
    show(senderName, BODY.heart!, 'heart', '/?go=chat', s.vibration ? [40, 60, 40] : null);
    return;
  }
  if (!s.notifyMessages) return;
  show(senderName, BODY[kind] ?? BODY.text!, 'chat', '/?go=chat', null);
}

export function notifyCall(senderName: string): void {
  const s = app().settings;
  if (!s.notifyCalls) return;
  show(senderName, 'Зовёт', 'call', '/?go=call', s.vibration ? [400, 200, 400, 200, 400] : null);
}

export function notifyCinema(senderName: string): void {
  if (!app().settings.notifyCinema) return;
  show(senderName, 'Зовёт смотреть', 'cinema', '/?go=cinema', null);
}
