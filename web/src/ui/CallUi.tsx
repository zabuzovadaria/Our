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

/** Плавающее окно звонка, когда уходите из приложения. */
export function CallPip() {
  const phase = useCall((s) => s.phase);
  const remote = useCall((s) => s.remote);
  const tick = useCall((s) => s.tick);
  const partner = useApp((s) => s.partner?.name ?? 'Звонок');
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (phase === 'idle' || !remote) {
      el.srcObject = null;
      if (document.pictureInPictureElement === el) void document.exitPictureInPicture().catch(() => {});
      setPip(false);
      return;
    }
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
    const stream = canvas.captureStream(2);
    const video = remote.getVideoTracks().find((t) => t.readyState === 'live');
    if (video) stream.addTrack(video);
    const audio = remote.getAudioTracks().find((t) => t.readyState === 'live');
    if (audio) stream.addTrack(audio);
    el.srcObject = stream;
    el.muted = true;
    const withPip = el as HTMLVideoElement & { autoPictureInPicture?: boolean };
    withPip.autoPictureInPicture = true;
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
    return () => {
      el.removeEventListener('enterpictureinpicture', onEnter);
      el.removeEventListener('leavepictureinpicture', onLeave);
      stream.getTracks().forEach((t) => {
        if (t.kind !== 'audio' && t.kind !== 'video') t.stop();
        else if (!remote.getTracks().includes(t)) t.stop();
      });
    };
  }, [phase, remote, tick, partner]);

  useEffect(() => {
    const onHide = () => {
      const el = ref.current;
      if (document.visibilityState !== 'hidden' || !el || phase !== 'active') return;
      if (!document.pictureInPictureEnabled || document.pictureInPictureElement) return;
      el.muted = false;
      setPip(true);
      void el.requestPictureInPicture().catch(() => {
        el.muted = true;
        setPip(false);
      });
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [phase]);

  if (phase === 'idle') return null;
  return <video ref={ref} className="call-pip-src" autoPlay playsInline />;
}

export async function openCallPip(): Promise<void> {
  const el = document.querySelector<HTMLVideoElement>('.call-pip-src');
  if (!el || !document.pictureInPictureEnabled) {
    toast('Окно в окне на этом телефоне недоступно');
    return;
  }
  try {
    if (document.pictureInPictureElement === el) {
      await document.exitPictureInPicture();
      return;
    }
    el.muted = false;
    setPip(true);
    await el.requestPictureInPicture();
  } catch {
    el.muted = true;
    setPip(false);
    toast('Не удалось открыть окно звонка');
  }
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
      {showRemote && <StreamVideo stream={c.remote} tick={c.tick} className="call-remote" />}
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
          <button type="button" className="call-btn" onClick={() => void openCallPip()} aria-label="Окно в окне">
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

/** Разговор свёрнут: маленькое окно поверх чата, кино и настроек. Его можно двигать. */
export function MiniCall() {
  const partner = useApp((s) => s.partner);
  const c = useCall();
  const clock = useCallClock();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef({ on: false, moved: false, dx: 0, dy: 0 });
  const box = useRef<HTMLDivElement>(null);
  const showRemote = c.remoteCam && c.phase === 'active';

  const clamp = (x: number, y: number) => {
    const parent = box.current?.parentElement?.getBoundingClientRect();
    const w = parent?.width ?? window.innerWidth;
    const h = parent?.height ?? window.innerHeight;
    return {
      x: Math.min(w - MINI_W - 8, Math.max(8, x)),
      y: Math.min(h - MINI_H - 8, Math.max(8, y)),
    };
  };

  return (
    <div
      ref={box}
      className={`mini-call ${showRemote ? 'with-video' : ''}`}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined}
      role="button"
      tabIndex={0}
      aria-label="Вернуться к звонку"
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') setMinimized(false);
      }}
      onPointerDown={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        const parent = e.currentTarget.parentElement!.getBoundingClientRect();
        drag.current = { on: true, moved: false, dx: e.clientX - r.left + parent.left, dy: e.clientY - r.top + parent.top };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d.on) return;
        const next = clamp(e.clientX - d.dx, e.clientY - d.dy);
        const r = e.currentTarget.getBoundingClientRect();
        const parent = e.currentTarget.parentElement!.getBoundingClientRect();
        if (!d.moved && Math.hypot(next.x - (r.left - parent.left), next.y - (r.top - parent.top)) < 6) return;
        d.moved = true;
        setPos(next);
      }}
      onPointerUp={() => {
        const d = drag.current;
        if (d.on && !d.moved) setMinimized(false);
        d.on = false;
      }}
      onPointerCancel={() => {
        drag.current.on = false;
      }}
    >
      {showRemote ? (
        <StreamVideo stream={c.remote} tick={c.tick} />
      ) : (
        <div className="mini-face">
          <Avatar user={partner} size={52} />
        </div>
      )}
      <span className="mini-label">
        {c.phase === 'active' ? (c.reconnecting ? 'нет связи…' : `на связи · ${clock}`) : 'вызов…'}
      </span>
    </div>
  );
}
