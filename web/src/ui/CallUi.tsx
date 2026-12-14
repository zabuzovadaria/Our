// Звонок: входящий, экран разговора, маленькое окно и звук партнёра.
import { useEffect, useRef, useState } from 'react';
import { mmss } from '../lib/format.ts';
import {
  acceptCall,
  declineCall,
  devicePrefs,
  hangup,
  setMinimized,
  switchCamera,
  toggleCam,
  toggleMic,
  useCall,
} from '../state/call.ts';
import { useApp } from '../state/store.ts';
import { HeartButton } from './HeartButton.tsx';
import { Avatar, useTicker } from './common.tsx';
import {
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

  useEffect(() => {
    if (ref.current && canSetVolume) ref.current.volume = volume;
  }, [volume]);

  return <audio ref={ref} autoPlay />;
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
