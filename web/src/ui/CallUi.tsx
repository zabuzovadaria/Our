// Звонок: входящий, экран разговора, маленькое окно и звук партнёра.
import { useEffect, useRef, useState } from 'react';
import { mmss } from '../lib/format.ts';
import { isIOS } from '../lib/platform.ts';
import {
  acceptCall,
  declineCall,
  devicePrefs,
  hangup,
  setMinimized,
  setPip,
  switchCamera,
  toggleCam,
  toggleMic,
  toggleVideoFocus,
  useCall,
} from '../state/call.ts';
import { toast, useApp } from '../state/store.ts';
import { HeartButton } from './HeartButton.tsx';
import { Avatar, useTicker } from './common.tsx';
import {
  IconExpand,
  IconFlip,
  IconLock,
  IconMic,
  IconMicOff,
  IconMinimize,
  IconPhone,
  IconPhoneOff,
  IconVideo,
  IconVideoOff,
} from './icons.tsx';

/** iPhone не даёт странице менять громкость звука: там ползунок голоса не показываем. */
export const canSetVolume = ((): boolean => {
  try {
    const a = document.createElement('audio');
    a.volume = 0.5;
    return a.volume === 0.5;
  } catch {
    return false;
  }
})();

function StreamVideo({
  stream,
  tick,
  className,
}: {
  stream: MediaStream | null;
  tick: number;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => {});
  }, [stream, tick]);
  // Звук идёт отдельным элементом, поэтому картинка всегда без звука.
  return <video ref={ref} className={className} autoPlay muted playsInline />;
}

/** Голос партнёра. Элемент живёт всё время, чтобы звук не прерывался при смене экранов. */
export function RemoteAudio() {
  const remote = useCall((s) => s.remote);
  const tick = useCall((s) => s.tick);
  const volume = useCall((s) => s.voiceVolume);
  const ref = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== remote) el.srcObject = remote;
    if (remote) {
      const sink = devicePrefs.get('speaker');
      const withSink = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
      if (sink && withSink.setSinkId) void withSink.setSinkId(sink).catch(() => {});
      void el.play().catch(() => {});
    }
  }, [remote, tick]);

  const pip = useCall((s) => s.pip);
  useEffect(() => {
    // В системном окне Android звук остаётся у страницы. В окне браузера голос идёт из самого окна.
    if (ref.current && canSetVolume) ref.current.volume = pip && !nativePip() ? 0 : volume;
  }, [volume, pip]);

  return <audio ref={ref} autoPlay />;
}

type PipVideo = HTMLVideoElement & {
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

function remotePicture(stream: MediaStream | null): boolean {
  const track = stream?.getVideoTracks().find((t) => t.readyState === 'live');
  return !!track && !track.muted;
}

const pipVideo = (): PipVideo | null => document.querySelector<PipVideo>('video.call-pip-src');

type NativePip = {
  pipAvailable: () => boolean;
  enterPip: () => void;
  exitPip: () => void;
  setCallActive: (on: boolean) => void;
};

/** Оболочка Android: системное окно звонка открывает само приложение. */
const nativePip = (): NativePip | null => {
  const bridge = (window as Window & { MezhduNamiNative?: NativePip }).MezhduNamiNative;
  try {
    return bridge?.pipAvailable?.() ? bridge : null;
  } catch {
    return null;
  }
};

const inNativePip = (): boolean => document.documentElement.classList.contains('native-pip');

const inPip = (el: PipVideo): boolean =>
  inNativePip() || document.pictureInPictureElement === el || el.webkitPresentationMode === 'picture-in-picture';

/**
 * Телефон разрешает окно в окне. На iPhone приложение с экрана «Домой» его не получает,
 * хотя общая проверка браузера говорит «да»: там верить можно только проверке самого видео.
 */
export function pipSupported(): boolean {
  if (nativePip()) return true;
  const el = pipVideo();
  if (el?.webkitSupportsPresentationMode) return el.webkitSupportsPresentationMode('picture-in-picture');
  return !!document.pictureInPictureEnabled;
}

function enterNativePip(): Promise<void> {
  const bridge = nativePip();
  if (!bridge) return Promise.reject(new Error('pip'));
  if (inNativePip()) {
    setPip(true);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('nativepip', onPip);
      reject(new Error('pip'));
    }, 2500);
    const onPip = (ev: Event) => {
      if (!(ev as CustomEvent<boolean>).detail) return;
      window.clearTimeout(timer);
      window.removeEventListener('nativepip', onPip);
      setPip(true);
      resolve();
    };
    window.addEventListener('nativepip', onPip);
    bridge.enterPip();
  });
}

/** Открыть окно. Вызывать только из нажатия: без него браузер откажет. */
function enterPip(el: PipVideo): Promise<void> {
  if (nativePip()) return enterNativePip();
  void el.play().catch(() => {});
  if (el.webkitSupportsPresentationMode?.('picture-in-picture') && el.webkitSetPresentationMode) {
    el.webkitSetPresentationMode('picture-in-picture');
    // WebKit не сообщает об отказе: проверяем, открылось ли окно.
    return new Promise((resolve, reject) =>
      window.setTimeout(() => {
        if (!inPip(el)) {
          reject(new Error('pip'));
          return;
        }
        setPip(true);
        resolve();
      }, 400),
    );
  }
  if (!document.pictureInPictureEnabled) return Promise.reject(new Error('pip'));
  const start = () =>
    (document.pictureInPictureElement === el ? Promise.resolve() : el.requestPictureInPicture().then(() => {})).then(() =>
      setPip(true),
    );
  if (el.readyState >= 1) return start();
  // Поток с холста иногда ещё без кадра. Короткое ожидание жест нажатия не срывает.
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      el.removeEventListener('loadedmetadata', onMeta);
      if (el.readyState >= 1) start().then(resolve, reject);
      else reject(new Error('pip'));
    }, 700);
    const onMeta = () => {
      window.clearTimeout(timer);
      start().then(resolve, reject);
    };
    el.addEventListener('loadedmetadata', onMeta, { once: true });
  });
}

async function leavePip(el: PipVideo): Promise<void> {
  if (inNativePip()) nativePip()?.exitPip();
  if (el.webkitPresentationMode === 'picture-in-picture') el.webkitSetPresentationMode?.('inline');
  if (document.pictureInPictureElement === el) await document.exitPictureInPicture();
  setPip(false);
}

const PIP_W = 360;
const PIP_H = 480;

/**
 * Плавающее окно звонка, когда уходите из приложения. В скрытое видео всё время рисуется
 * собеседник: его картинка или карточка с именем. Chrome на компьютере открывает такое окно
 * сам, когда уходят со вкладки. На телефоне окно открывается кнопкой, а дальше можно выйти.
 */
export function CallPip() {
  const phase = useCall((s) => s.phase);
  const remote = useCall((s) => s.remote);
  const remoteCam = useCall((s) => s.remoteCam);
  const remoteMic = useCall((s) => s.remoteMic);
  const micOn = useCall((s) => s.micOn);
  const camOn = useCall((s) => s.camOn);
  const local = useCall((s) => s.local);
  const facing = useCall((s) => s.facing);
  const videoFocus = useCall((s) => s.videoFocus);
  const partner = useApp((s) => s.partner);
  const name = partner?.name ?? 'Звонок';
  const out = useRef<HTMLVideoElement>(null);
  const src = useRef<HTMLVideoElement>(null);
  const selfFeed = useRef<HTMLVideoElement>(null);
  const live = useRef({
    remote,
    local,
    remoteCam,
    remoteMic,
    camOn,
    facing,
    videoFocus,
    name,
    initial: partner?.name?.[0]?.toUpperCase() ?? '♥',
  });
  live.current = {
    remote,
    local,
    remoteCam,
    remoteMic,
    camOn,
    facing,
    videoFocus,
    name,
    initial: partner?.name?.[0]?.toUpperCase() ?? '♥',
  };
  const on = phase !== 'idle' && !!remote;

  useEffect(() => {
    nativePip()?.setCallActive(phase === 'active' || phase === 'connecting');
  }, [phase]);

  useEffect(() => () => nativePip()?.setCallActive(false), []);

  useEffect(() => {
    const onNative = (ev: Event) => setPip(!!(ev as CustomEvent<boolean>).detail);
    window.addEventListener('nativepip', onNative);
    return () => window.removeEventListener('nativepip', onNative);
  }, []);

  // Картинка для окна рисуется, пока идёт разговор.
  useEffect(() => {
    const el = out.current as PipVideo | null;
    const feed = src.current;
    const localEl = selfFeed.current;
    if (!on || !el || !feed) return;
    const canvas = document.createElement('canvas');
    canvas.width = PIP_W;
    canvas.height = PIP_H;
    const ctx = canvas.getContext('2d');
    const paint = () => {
      if (!ctx) return;
      const s = live.current;
      if (feed.srcObject !== s.remote) {
        feed.srcObject = s.remote;
        void feed.play().catch(() => {});
      }
      ctx.fillStyle = '#161922';
      ctx.fillRect(0, 0, PIP_W, PIP_H);
      const vw = feed.videoWidth;
      const vh = feed.videoHeight;
      const drawCover = (video: HTMLVideoElement, x: number, y: number, w: number, h: number, mirror: boolean) => {
        const iw = video.videoWidth;
        const ih = video.videoHeight;
        if (!iw || !ih) return false;
        const k = Math.max(w / iw, h / ih);
        const dw = iw * k;
        const dh = ih * k;
        ctx.save();
        ctx.translate(x + w / 2, y + h / 2);
        if (mirror) ctx.scale(-1, 1);
        ctx.drawImage(video, -dw / 2, -dh / 2, dw, dh);
        ctx.restore();
        return true;
      };

      const partnerMain = s.videoFocus !== 'self';
      let drew = false;
      if (s.camOn && s.local && localEl && !partnerMain) {
        if (localEl.srcObject !== s.local) {
          localEl.srcObject = s.local;
          void localEl.play().catch(() => {});
        }
        if (drawCover(localEl, 0, 0, PIP_W, PIP_H, s.facing === 'user')) drew = true;
      }
      if (!drew && s.remoteCam && vw && vh && remotePicture(s.remote)) {
        if (drawCover(feed, 0, 0, PIP_W, PIP_H, false)) drew = true;
      }
      if (drew && s.camOn && s.local && localEl && partnerMain) {
        const pw = 108;
        const ph = 144;
        const px = PIP_W - pw - 14;
        const py = PIP_H - ph - 18;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
        ctx.beginPath();
        ctx.roundRect(px - 3, py - 3, pw + 6, ph + 6, 14);
        ctx.fill();
        if (localEl.srcObject !== s.local) {
          localEl.srcObject = s.local;
          void localEl.play().catch(() => {});
        }
        drawCover(localEl, px, py, pw, ph, s.facing === 'user');
      } else if (!drew) {
        ctx.fillStyle = '#e87892';
        ctx.beginPath();
        ctx.arc(PIP_W / 2, PIP_H / 2 - 40, 64, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = '600 56px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(s.initial, PIP_W / 2, PIP_H / 2 - 38);
        ctx.fillStyle = '#eef1fb';
        ctx.font = '600 26px system-ui, sans-serif';
        ctx.fillText(s.name, PIP_W / 2, PIP_H / 2 + 70);
        if (!s.remoteMic) {
          ctx.fillStyle = '#aab0c0';
          ctx.font = '500 20px system-ui, sans-serif';
          ctx.fillText('микрофон выключен', PIP_W / 2, PIP_H / 2 + 106);
        }
      }
    };
    paint();
    // Таймер, а не кадры экрана: в фоне страница почти не рисуется, а окно должно жить.
    const timer = window.setInterval(paint, 66);
    const stream = canvas.captureStream(15);
    el.srcObject = stream;
    void el.play().catch(() => {});
    const onEnter = () => setPip(true);
    const onLeave = () => setPip(false);
    const onWebkit = () => setPip(el.webkitPresentationMode === 'picture-in-picture');
    el.addEventListener('enterpictureinpicture', onEnter);
    el.addEventListener('leavepictureinpicture', onLeave);
    el.addEventListener('webkitpresentationmodechanged', onWebkit);
    return () => {
      clearInterval(timer);
      el.removeEventListener('enterpictureinpicture', onEnter);
      el.removeEventListener('leavepictureinpicture', onLeave);
      el.removeEventListener('webkitpresentationmodechanged', onWebkit);
      void leavePip(el).catch(() => {});
      el.srcObject = null;
      feed.srcObject = null;
      if (localEl) localEl.srcObject = null;
      for (const t of stream.getTracks()) t.stop();
    };
  }, [on]);

  // Разговор для системы: кнопки звонка на экране блокировки и окно в окне при уходе со вкладки.
  useEffect(() => {
    const ms = navigator.mediaSession as MediaSession | undefined;
    if (!ms || phase !== 'active') return;
    ms.metadata = new MediaMetadata({ title: name, artist: 'Между нами' });
    ms.playbackState = 'playing';
  const set = (action: string, handler: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action as MediaSessionAction, handler);
    } catch {
      // браузер не знает такой кнопки
    }
  };
  set('enterpictureinpicture', () => {
    const el = pipVideo();
    if (el && !inPip(el)) void enterPip(el).catch(() => {});
  });
  set('togglemicrophone', (d) => {
    const want = !(d as MediaSessionActionDetails & { isActivating?: boolean }).isActivating;
    if (useCall.getState().micOn !== want) toggleMic();
  });
  set('togglecamera', (d) => {
    const want = !(d as MediaSessionActionDetails & { isActivating?: boolean }).isActivating;
    if (useCall.getState().camOn !== want) void toggleCam();
  });
  set('hangup', () => hangup());
  return () => {
    for (const a of ['enterpictureinpicture', 'togglemicrophone', 'togglecamera', 'hangup']) set(a, null);
      ms.playbackState = 'none';
      ms.metadata = null;
    };
  }, [phase, name]);

  useEffect(() => {
    const ms = navigator.mediaSession as
      | (MediaSession & { setMicrophoneActive?: (on: boolean) => void; setCameraActive?: (on: boolean) => void })
      | undefined;
    if (phase !== 'active') return;
    try {
      ms?.setMicrophoneActive?.(micOn);
      ms?.setCameraActive?.(camOn);
    } catch {
      // браузер не показывает состояние микрофона и камеры
    }
  }, [phase, micOn, camOn]);

  // Вернулись в приложение: окно закрывается само.
  useEffect(() => {
    const onVisible = () => {
      const el = pipVideo();
      if (document.visibilityState !== 'visible' || !el || !inPip(el)) return;
      // Системное окно Android закрывается нажатием на него, страница его не гасит.
      if (inNativePip()) return;
      void leavePip(el).catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  if (!on) return null;
  return (
    <>
      <video ref={src} className="call-pip-feed" muted playsInline />
      <video ref={selfFeed} className="call-pip-feed" muted playsInline />
      <video ref={out} className="call-pip-src" muted playsInline />
    </>
  );
}

export function openCallPip(): void {
  const el = pipVideo();
  if (!el) {
    toast('Окно откроется, когда звонок соединится');
    return;
  }
  if (!pipSupported()) {
    toast(
      isIOS
        ? 'На iPhone окно в окне работает, только если открыть сайт в Safari. Приложению с экрана «Домой» iPhone его не даёт'
        : 'Окно в окне на этом телефоне недоступно',
    );
    return;
  }
  if (inPip(el)) {
    if (inNativePip()) nativePip()?.exitPip();
    else void leavePip(el).catch(() => {});
    return;
  }
  void enterPip(el).catch(() => {
    setPip(false);
    toast('Не удалось открыть окно звонка');
  });
}

function useCallClock(): string {
  const startedAt = useCall((s) => s.startedAt);
  useTicker(1000, !!startedAt);
  return startedAt ? mmss((Date.now() - startedAt) / 1000) : '';
}

function statusText(phase: string, reconnecting: boolean, clock: string): string {
  if (reconnecting) return 'Связь прервалась. Восстанавливаем…';
  if (phase === 'outgoing') return 'Вызов…';
  if (phase === 'connecting') return 'Соединение…';
  return clock;
}

export function IncomingCall() {
  const partner = useApp((s) => s.partner);
  const video = useCall((s) => s.video);
  return (
    <div className="call incoming" role="alertdialog" aria-label="Входящий звонок">
      <div className="call-center">
        <div className="call-pulse">
          <Avatar user={partner} size={132} />
        </div>
        <h2>{partner?.name}</h2>
        <p className="call-status">{video ? 'Видеозвонок' : 'Звонок'}</p>
      </div>
      <div className="call-controls answer">
        <div>
          <button type="button" className="call-btn end" onClick={declineCall} aria-label="Отклонить">
            <IconPhoneOff size={30} />
          </button>
          <span>Отклонить</span>
        </div>
        <div>
          <button type="button" className="call-btn accept" onClick={() => void acceptCall()} aria-label="Ответить">
            {video ? <IconVideo size={30} /> : <IconPhone size={30} />}
          </button>
          <span>Ответить</span>
        </div>
      </div>
    </div>
  );
}

export function CallScreen() {
  const partner = useApp((s) => s.partner);
  const c = useCall();
  const clock = useCallClock();
  const showRemote = c.remoteCam && c.phase === 'active';
  const canSwap = showRemote && c.camOn;
  const partnerMain = c.videoFocus === 'partner';
  const mainStream = canSwap && !partnerMain ? c.local : c.remote;
  const pipStream = canSwap && !partnerMain ? c.remote : c.local;
  const mainMirror = canSwap && !partnerMain && c.facing === 'user';
  const pipMirror = canSwap && partnerMain && c.facing === 'user';

  return (
    <div className={`call ${showRemote ? 'with-video' : ''}`} role="dialog" aria-label="Звонок">
      {showRemote && (
        <button
          type="button"
          className="call-remote-tap"
          disabled={!canSwap}
          aria-label={canSwap ? (partnerMain ? 'Показать себя на весь экран' : 'Показать собеседника') : undefined}
          onClick={() => canSwap && toggleVideoFocus()}
        >
          <StreamVideo
            stream={mainStream}
            tick={c.tick}
            className={`call-remote call-remote-video ${mainMirror ? 'mirror' : ''}`}
          />
        </button>
      )}
      <div className="call-top">
        <button type="button" className="call-min" onClick={() => setMinimized(true)} aria-label="Свернуть звонок">
          <IconMinimize />
        </button>
        <span className="call-e2e">
          <IconLock size={14} />
          Звонок зашифрован
        </span>
      </div>

      {showRemote ? (
        <div className="call-strip">
          <b>{partner?.name}</b>
          <span>{statusText(c.phase, c.reconnecting, clock)}</span>
        </div>
      ) : (
        <div className="call-center">
          <div className={c.phase === 'outgoing' ? 'call-pulse' : ''}>
            <Avatar user={partner} size={132} />
          </div>
          <h2>{partner?.name}</h2>
          <p className="call-status">{statusText(c.phase, c.reconnecting, clock)}</p>
        </div>
      )}

      {c.phase === 'active' && !c.remoteMic && <div className="call-note">У {partner?.name} выключен микрофон</div>}

      {c.camOn && showRemote && (
        <button
          type="button"
          className="call-self-tap"
          aria-label={canSwap ? (partnerMain ? 'Показать себя на весь экран' : 'Показать собеседника') : 'Ваша камера'}
          onClick={() => (canSwap ? toggleVideoFocus() : undefined)}
        >
          <StreamVideo stream={pipStream} tick={c.tick} className={`call-self ${pipMirror ? 'mirror' : ''}`} />
          {canSwap && <span className="call-self-badge">{partnerMain ? 'Вы' : partner?.name ?? 'Партнёр'}</span>}
        </button>
      )}
      {c.camOn && !showRemote && (
        <StreamVideo
          stream={c.local}
          tick={c.tick}
          className={`call-self call-self-sole ${c.facing === 'user' ? 'mirror' : ''}`}
        />
      )}

      <div className="call-controls">
        <button
          type="button"
          className={`call-btn ${c.micOn ? '' : 'off'}`}
          onClick={toggleMic}
          disabled={!c.local}
          aria-label={c.micOn ? 'Выключить микрофон' : 'Включить микрофон'}
          aria-pressed={!c.micOn}
        >
          {c.micOn ? <IconMic size={26} /> : <IconMicOff size={26} />}
        </button>
        <button
          type="button"
          className={`call-btn ${c.camOn ? '' : 'off'}`}
          onClick={() => void toggleCam()}
          disabled={!c.local}
          aria-label={c.camOn ? 'Выключить камеру' : 'Включить камеру'}
          aria-pressed={!c.camOn}
        >
          {c.camOn ? <IconVideo size={26} /> : <IconVideoOff size={26} />}
        </button>
        {c.camOn && (
          <button type="button" className="call-btn" onClick={() => void switchCamera()} aria-label="Сменить камеру">
            <IconFlip size={26} />
          </button>
        )}
        <HeartButton className="in-call" />
        {c.phase === 'active' && (
          <button type="button" className="call-btn" onClick={() => openCallPip()} aria-label="Окно в окне">
            <IconExpand size={26} />
          </button>
        )}
        <button type="button" className="call-btn end" onClick={hangup} aria-label="Завершить звонок">
          <IconPhoneOff size={30} />
        </button>
      </div>
    </div>
  );
}

const MINI_W = 124;
const MINI_H = 168;
const MINI_GAP = 8;
const MINI_KEY = 'mini-call-pos';

/** Куда окно поставили в прошлый раз: край экрана и высота */
interface MiniSpot {
  side: 'left' | 'right';
  y: number;
}

function readSpot(): MiniSpot | null {
  try {
    const v = JSON.parse(localStorage.getItem(MINI_KEY) ?? 'null') as MiniSpot | null;
    return v && (v.side === 'left' || v.side === 'right') && Number.isFinite(v.y) ? v : null;
  } catch {
    return null;
  }
}

let miniSpot: MiniSpot | null = readSpot();

/**
 * Разговор свёрнут: одно окно поверх чата, кино и настроек. В нём партнёр и, если камера включена, вы сами.
 * Окно двигается пальцем и прилипает к ближнему краю. Нажатие возвращает к звонку.
 */
export function MiniCall() {
  const partner = useApp((s) => s.partner);
  const c = useCall();
  const clock = useCallClock();
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef({ on: false, moved: false, dx: 0, dy: 0 });
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const showRemote = c.phase === 'active' && c.remoteCam && remotePicture(c.remote);
  const showSelf = c.camOn && !!c.local;
  const canSwap = showRemote && showSelf;
  const partnerMain = c.videoFocus === 'partner';
  const mainStream = canSwap && !partnerMain ? c.local : c.remote;
  const pipStream = canSwap && !partnerMain ? c.remote : c.local;
  const mainMirror = canSwap && !partnerMain && c.facing === 'user';
  const pipMirror = canSwap && partnerMain && c.facing === 'user';

  const area = () => {
    const r = box.current?.parentElement?.getBoundingClientRect();
    return { left: r?.left ?? 0, top: r?.top ?? 0, w: r?.width ?? window.innerWidth, h: r?.height ?? window.innerHeight };
  };
  const compact = !showRemote && !showSelf;
  const clampY = (y: number, h: number) =>
    Math.max(MINI_GAP, Math.min(h - (compact ? 40 : MINI_H) - MINI_GAP, y));
  const sideX = (side: MiniSpot['side'], w: number) => (side === 'left' ? MINI_GAP : w - MINI_W - MINI_GAP);

  // Окно встаёт туда, где его оставили, и не уезжает за край при повороте телефона.
  useEffect(() => {
    const place = () => {
      if (!miniSpot || drag.current.on) return;
      const a = area();
      setPos({ x: sideX(miniSpot.side, a.w), y: clampY(miniSpot.y, a.h) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [compact]);

  const drop = () => {
    const d = drag.current;
    if (!d.on) return;
    d.on = false;
    setDragging(false);
    if (!d.moved) return;
    const a = area();
    const r = box.current!.getBoundingClientRect();
    const side: MiniSpot['side'] = r.left - a.left + MINI_W / 2 < a.w / 2 ? 'left' : 'right';
    miniSpot = { side, y: clampY(r.top - a.top, a.h) };
    try {
      localStorage.setItem(MINI_KEY, JSON.stringify(miniSpot));
    } catch {
      // место не запомнится, окно всё равно работает
    }
    setPos({ x: sideX(side, a.w), y: miniSpot.y });
  };

  return (
    <div
      ref={box}
      className={`mini-call ${compact ? 'audio-only' : ''} ${showRemote ? 'with-video' : ''} ${dragging ? 'dragging' : ''}`}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined}
      role="button"
      tabIndex={0}
      aria-label="Вернуться к звонку"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') setMinimized(false);
      }}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('.mini-self-tap')) return;
        const r = e.currentTarget.getBoundingClientRect();
        drag.current = { on: true, moved: false, dx: e.clientX - r.left, dy: e.clientY - r.top };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d.on) return;
        const a = area();
        const r = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - d.dx - a.left;
        const y = e.clientY - d.dy - a.top;
        if (!d.moved && Math.hypot(x - (r.left - a.left), y - (r.top - a.top)) < 6) return;
        if (!d.moved) setDragging(true);
        d.moved = true;
        setPos({
          x: Math.min(a.w - MINI_W - MINI_GAP, Math.max(MINI_GAP, x)),
          y: clampY(y, a.h),
        });
      }}
      onPointerUp={() => {
        if (drag.current.on && !drag.current.moved) setMinimized(false);
        drop();
      }}
      onPointerCancel={drop}
    >
      {showRemote || (canSwap && !partnerMain) ? (
        <StreamVideo
          stream={showRemote ? mainStream : c.local!}
          tick={c.tick}
          className={`call-remote-video ${mainMirror ? 'mirror' : ''}`}
        />
      ) : (
        <div className="mini-face">
          <Avatar user={partner} size={52} />
        </div>
      )}
      {showSelf && showRemote && (
        <button
          type="button"
          className="mini-self-tap"
          aria-label={partnerMain ? 'Показать себя крупно' : 'Показать собеседника'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            toggleVideoFocus();
          }}
        >
          <StreamVideo stream={pipStream} tick={c.tick} className={`mini-self ${pipMirror ? 'mirror' : ''}`} />
        </button>
      )}
      {showSelf && !showRemote && (
        <StreamVideo stream={c.local} tick={c.tick} className={`mini-self ${c.facing === 'user' ? 'mirror' : ''}`} />
      )}
      <span className="mini-label">
        {c.phase === 'active' ? (c.reconnecting ? 'нет связи…' : `на связи · ${clock}`) : c.phase === 'connecting' ? 'соединяем…' : 'вызов…'}
      </span>
    </div>
  );
}
