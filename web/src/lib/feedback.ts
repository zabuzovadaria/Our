// Вибрация и короткие звуки. В APK звук идёт через нативный мост — Web Audio в WebView ненадёжен.
import { isNativeApp, nativeApp } from './native.ts';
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

async function ensureAudio(): Promise<boolean> {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') await audio.resume();
    return audio.state === 'running';
  } catch {
    return false;
  }
}

function tone(freq: number, at: number, dur: number, gain = 0.07, type: OscillatorType = 'sine'): void {
  void ensureAudio().then((ok) => {
    if (!ok || !audio) return;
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
  });
}

type FeedbackKind = 'heart' | 'incoming' | 'outgoing';

function nativeFeedback(kind: FeedbackKind): boolean {
  const native = nativeApp();
  if (!native?.playFeedback) return false;
  try {
    native.playFeedback(kind);
    return true;
  } catch {
    return false;
  }
}

/** Два мягких удара: «тук-тук». */
export function heartSound(): void {
  unlockAudio();
  if (nativeFeedback('heart')) return;
  tone(196, 0, 0.16, 0.16);
  tone(165, 0.17, 0.22, 0.13);
}

/** Сердечко: в APK звук и вибрация независимы (как в мессенджерах), не «или-или». */
export function heartHaptic(
  pattern: number[],
  opts: { sound: boolean; vibration: boolean },
): void {
  unlockAudio();
  if (isNativeApp()) {
    if (opts.sound) {
      if (!nativeFeedback('heart')) {
        tone(196, 0, 0.16, 0.16);
        tone(165, 0.17, 0.22, 0.13);
      }
    }
    if (opts.vibration && canVibrate()) vibrate(pattern);
    return;
  }
  if (canVibrate() && opts.vibration) vibrate(pattern);
  else if (opts.sound) heartSound();
}

export function vibrate(pattern: number | number[]): void {
  const shim = (window as Window & { __mezhduVibrate?: (p: number | number[]) => boolean }).__mezhduVibrate;
  if (shim?.(pattern)) return;
  const native = nativeApp();
  if (native?.vibrate) {
    try {
      native.vibrate(typeof pattern === 'number' ? String(pattern) : JSON.stringify(pattern));
      return;
    } catch {
      // упадём на navigator
    }
  }
  if (canVibrate() && typeof navigator.vibrate === 'function') navigator.vibrate(pattern);
}

/** Одно сердечко: короткое двойное касание. */
export const HEART_TAP = [40, 60, 40];
/** Такт пульса: «тук-тук», дальше пауза до следующего такта. */
export const HEART_BEAT = [55, 90, 55];

/** Гудки исходящего или звонок входящего. Возвращает функцию остановки. */
export function startRinging(kind: 'incoming' | 'outgoing', withVibration: boolean): () => void {
  unlockAudio();
  const useNative = isNativeApp();
  const play = () => {
    if (kind === 'incoming') {
      if (!nativeFeedback('incoming')) {
        tone(784, 0, 0.18, 0.12);
        tone(988, 0.2, 0.18, 0.12);
        tone(1175, 0.4, 0.3, 0.12);
      }
      if (withVibration) vibrate([300, 150, 300]);
    } else {
      if (!nativeFeedback('outgoing')) tone(440, 0, 0.9, 0.08);
    }
  };
  play();
  const timer = window.setInterval(play, kind === 'incoming' ? (useNative ? 2800 : 2200) : 3000);
  return () => {
    clearInterval(timer);
    nativeApp()?.stopRingtone?.();
    if (kind === 'incoming') vibrate(0);
  };
}