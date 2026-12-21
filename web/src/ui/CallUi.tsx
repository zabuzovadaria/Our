// Звонок: входящий, экран разговора, маленькое окно и звук партнёра.
import { useEffect, useRef, useState } from 'react';
import { mmss } from '../lib/format.ts';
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
    if (ref.current && canSetVolume) ref.current.volume = pip ? 0 : volume;
  }, [volume, pip]);

  return <audio ref={ref} autoPlay />;
}

type PipVideo = HTMLVideoElement & {
  autoPictureInPicture?: boolean;
  webkitSupportsPresentationMode?: (mode: string) => boolean;
  webkitSetPresentationMode?: (mode: string) => void;
  webkitPresentationMode?: string;
};

function pipVideo(): PipVideo | null {
  return (
    document.querySelector<PipVideo>('video.call-pip-src') ??
    document.querySelector<PipVideo>('video.call-remote-video')
  );
}

function remotePicture(stream: MediaStream | null): boolean {
  const track = stream?.getVideoTracks().find((t) => t.readyState === 'live');
  return !!track && !track.muted;
}

function enterPip(el: PipVideo): Promise<void> {
  // Голос партнёра уже идёт через RemoteAudio. В окне звук нужен только запасному элементу.
  el.muted = !el.classList.contains('call-pip-src');
  void el.play().catch(() => {});
  if (el.webkitSupportsPresentationMode?.('picture-in-picture')) {
    el.webkitSetPresentationMode?.('picture-in-picture');
    setPip(true);
    return Promise.resolve();
  }
  if (!document.pictureInPictureEnabled) return Promise.reject(new Error('pip'));
  // Запрос должен уйти в том же нажатии: иначе браузер считает, что жеста не было.
  const started =
    document.pictureInPictureElement === el ? Promise.resolve() : el.requestPictureInPicture().then(() => {});
  return started.then(() => setPip(true));
}

async function leavePip(el: PipVideo): Promise<void> {
  if (el.webkitPresentationMode === 'picture-in-picture') el.webkitSetPresentationMode?.('inline');
  if (document.pictureInPictureElement === el) await document.exitPictureInPicture();
  if (el.classList.contains('call-remote-video')) el.muted = true;
  setPip(false);
}

/** Плавающее окно звонка, когда уходите из приложения. */
export function CallPip() {
  const phase = useCall((s) => s.phase);
  const remote = useCall((s) => s.remote);
  const remoteCam = useCall((s) => s.remoteCam);
  const tick = useCall((s) => s.tick);
  const partner = useApp((s) => s.partner?.name ?? 'Звонок');
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = ref.current as PipVideo | null;
    if (!el) return;
    if (phase === 'idle' || !remote) {
      el.srcObject = null;
      void leavePip(el).catch(() => {});
      return;
    }
    // Если у партнёра есть живое видео, в окно уходит именно оно. Иначе рисуем карточку со звуком.
    const liveVideo = remoteCam && remotePicture(remote);
    let canvasTrack: MediaStreamTrack | null = null;
    let timer = 0;
    if (liveVideo) {
      el.srcObject = remote;
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = 360;
      canvas.height = 200;
      const ctx = canvas.getContext('2d');
      const paint = () => {
        if (!ctx) return;
        ctx.fillStyle = '#161922';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#e87892';
        ctx.beginPath();
        ctx.arc(180, 78, 36, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#eef1fb';
        ctx.font = '600 22px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(partner, 180, 150);
      };
      paint();
      timer = window.setInterval(paint, 1000);
      const stream = canvas.captureStream(4);
      canvasTrack = stream.getVideoTracks()[0] ?? null;
      const audio = remote.getAudioTracks().find((t) => t.readyState === 'live');
      if (audio) stream.addTrack(audio);
      el.srcObject = stream;
    }
    el.muted = true;
    el.autoPictureInPicture = true;
    void el.play().catch(() => {});
    const onEnter = () => {
      el.muted = false;
      setPip(true);
    };
    const onLeave = () => {
      el.muted = true;
      setPip(false);
    };
    el.addEventListener('enterpictureinpicture', onEnter);
    el.addEventListener('leavepictureinpicture', onLeave);
    const onWebkit = () => {
      const on = el.webkitPresentationMode === 'picture-in-picture';
      el.muted = !on;
      setPip(on);
    };
    el.addEventListener('webkitpresentationmodechanged', onWebkit);
    return () => {
      clearInterval(timer);
      el.removeEventListener('enterpictureinpicture', onEnter);
      el.removeEventListener('leavepictureinpicture', onLeave);
      el.removeEventListener('webkitpresentationmodechanged', onWebkit);
      canvasTrack?.stop();
    };
  }, [phase, remote, remoteCam, tick, partner]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState !== 'hidden' || phase !== 'active') return;
      const el = pipVideo();
      if (!el) return;
      void enterPip(el).catch(() => {
        el.muted = true;
        setPip(false);
      });
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [phase]);

  if (phase === 'idle') return null;
  return <video ref={ref} className="call-pip-src" autoPlay playsInline />;
}

export function openCallPip(): void {
  const el = pipVideo();
  if (!el) {
    toast('Окно в окне на этом телефоне недоступно');
    return;
  }
  const open =
    document.pictureInPictureElement === el || el.webkitPresentationMode === 'picture-in-picture';
  if (open) {
    void leavePip(el).catch(() => {});
    return;
  }
  void enterPip(el).catch(() => {
    el.muted = el.classList.contains('call-pip-src');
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

  return (
    <div className={`call ${showRemote ? 'with-video' : ''}`} role="dialog" aria-label="Звонок">
      {showRemote && <StreamVideo stream={c.remote} tick={c.tick} className="call-remote call-remote-video" />}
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

      {c.camOn && (
        <StreamVideo stream={c.local} tick={c.tick} className={`call-self ${c.facing === 'user' ? 'mirror' : ''}`} />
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

const MINI_W = 112;
const MINI_H = 150;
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

  const area = () => {
    const r = box.current?.parentElement?.getBoundingClientRect();
    return { left: r?.left ?? 0, top: r?.top ?? 0, w: r?.width ?? window.innerWidth, h: r?.height ?? window.innerHeight };
  };
  const clampY = (y: number, h: number) => Math.min(h - MINI_H - MINI_GAP, Math.max(MINI_GAP, y));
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
  }, []);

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
      className={`mini-call ${showRemote ? 'with-video' : ''} ${dragging ? 'dragging' : ''}`}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined}
      role="button"
      tabIndex={0}
      aria-label="Вернуться к звонку"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') setMinimized(false);
      }}
      onPointerDown={(e) => {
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
      {showRemote ? (
        <StreamVideo stream={c.remote} tick={c.tick} className="call-remote-video" />
      ) : (
        <div className="mini-face">
          <Avatar user={partner} size={52} />
        </div>
      )}
      {showSelf && (
        <StreamVideo stream={c.local} tick={c.tick} className={`mini-self ${c.facing === 'user' ? 'mirror' : ''}`} />
      )}
      <span className="mini-label">
        {c.phase === 'active' ? (c.reconnecting ? 'нет связи…' : `на связи · ${clock}`) : 'вызов…'}
      </span>
    </div>
  );
}
