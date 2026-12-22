// Вибрация и короткие звуки. Звуки собираются на лету, файлов для них нет.
import { nativeApp } from './native.ts';
import { canVibrate } from './platform.ts';

let audio: AudioContext | null = null;

/** Браузер разрешает звук только после касания. Вызывается на первое нажатие в приложении. */
export function unlockAudio(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    // звука не будет, остальное работает
  }
}

function tone(freq: number, at: number, dur: number, gain = 0.07, type: OscillatorType = 'sine'): void {
  if (!audio || audio.state !== 'running') return;
  const t0 = audio.currentTime + at;
  const osc = audio.createOscillator();
  const g = audio.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(audio.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

/** Два мягких удара: «тук-тук». */
export function heartSound(): void {
  tone(196, 0, 0.16, 0.16);
  tone(165, 0.17, 0.22, 0.13);
}

export function vibrate(pattern: number | number[]): void {
  const shim = (window as Window & { __mezhduVibrate?: (p: number | number[]) => boolean }).__mezhduVibrate;
  if (shim?.(pattern)) return;
  const native = nativeApp();
  if (native?.vibrate) {
    try {
      native.vibrate(JSON.stringify(pattern));
      return;
    } catch {
      // упадём на navigator
    }
  }
  if (canVibrate()) navigator.vibrate(pattern);
}

/** Одно сердечко: короткое двойное касание. */
export const HEART_TAP = [40, 60, 40];
/** Такт пульса: «тук-тук», дальше пауза до следующего такта. */
export const HEART_BEAT = [55, 90, 55];

/** Гудки исходящего или звонок входящего. Возвращает функцию остановки. */
export function startRinging(kind: 'incoming' | 'outgoing', withVibration: boolean): () => void {
  const play = () => {
    if (kind === 'incoming') {
      tone(784, 0, 0.18, 0.09);
      tone(988, 0.2, 0.18, 0.09);
      tone(1175, 0.4, 0.3, 0.09);
      if (withVibration) vibrate([300, 150, 300]);
    } else {
      tone(440, 0, 0.9, 0.04);
    }
  };
  play();
  const timer = window.setInterval(play, kind === 'incoming' ? 2200 : 3000);
  return () => {
    clearInterval(timer);
    // Входящий не должен оставить после себя вибрацию.
    if (kind === 'incoming') vibrate(0);
  };
}
