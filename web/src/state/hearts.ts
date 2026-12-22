// «Сердечко»: одно касание или пульс, пока палец на кнопке.
import { HEART_BEAT, HEART_TAP, heartSound, vibrate } from '../lib/feedback.ts';
import { canVibrate } from '../lib/platform.ts';
import { socket } from '../lib/socket.ts';
import { sendHeart } from './chat.ts';
import { app } from './store.ts';

/** Не дольше 8 секунд за одно удержание. */
export const PULSE_MAX_MS = 8000;
/** Такт пульса: не чаще двух в секунду. */
export const BEAT_MS = 600;

type Spawn = (count: number) => void;
let spawn: Spawn = () => {};
/** Слой с летящими сердцами подключается сюда. */
export const setHeartLayer = (fn: Spawn): void => void (spawn = fn);

/** Отклик у получателя: вибрация на Android, короткий звук там, где вибрации нет. */
function feel(pattern: number[]): void {
  const s = app().settings;
  if (canVibrate() && s.vibration) vibrate(pattern);
  else if (s.heartSound) heartSound();
}

export function receiveHeart(n: number): void {
  spawn(Math.min(14, 5 + n * 2));
  feel(HEART_TAP);
}

// Пульс партнёра: бьётся, пока он держит кнопку.
let partnerTimer = 0;
let partnerStop = 0;

export function receivePulse(on: boolean): void {
  clearInterval(partnerTimer);
  clearTimeout(partnerStop);
  partnerTimer = 0;
  if (!on) return;
  const beat = () => {
    spawn(3);
    feel(HEART_BEAT);
  };
  beat();
  partnerTimer = window.setInterval(beat, BEAT_MS);
  // Если «стоп» потерялся по дороге, пульс всё равно не будет вечным.
  partnerStop = window.setTimeout(() => receivePulse(false), PULSE_MAX_MS + 1500);
}

/** Короткое нажатие: одно сердечко. */
export function tapHeart(): void {
  spawn(4);
  if (canVibrate() && app().settings.vibration) vibrate(15);
  void sendHeart(1, false);
}

// Свой пульс.
let myTimer = 0;
let myStop = 0;
let beats = 0;

export function pulsing(): boolean {
  return myTimer !== 0;
}

export function startPulse(onAutoStop: () => void): void {
  if (myTimer) return;
  beats = 0;
  socket.send({ t: 'heart:pulse', on: true });
  const beat = () => {
    beats++;
    spawn(2);
    if (canVibrate() && app().settings.vibration) vibrate(20);
  };
  beat();
  myTimer = window.setInterval(beat, BEAT_MS);
  myStop = window.setTimeout(() => {
    stopPulse();
    onAutoStop();
  }, PULSE_MAX_MS);
}

export function stopPulse(): void {
  if (!myTimer) return;
  clearInterval(myTimer);
  clearTimeout(myStop);
  myTimer = 0;
  socket.send({ t: 'heart:pulse', on: false });
  // В ленте пульс остаётся одной строкой «♥ × N».
  void sendHeart(beats, true);
}
