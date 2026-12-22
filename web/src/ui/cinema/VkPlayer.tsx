// Плеер ВК. Страница сама разговаривает с плеером сообщениями: сторонний скрипт ВК не нужен.
// Play, пауза и перемотка любого из двоих повторяются у второго.
import { useEffect, useRef, useState } from 'react';
import { embedUrl } from '../../lib/links.ts';
import { type Room, useCinema } from '../../state/cinema.ts';
import { attachPlayer } from './controls.ts';
import { noteFilmGesture } from './gesture.ts';
import { PlayerShield } from './PlayerShield.tsx';
import { type PlayerState, type Sync, startSync } from './sync.ts';

/** Что плеер ВК присылает странице */
interface VkMessage {
  event?: string;
  state?: string;
  time?: number;
  duration?: number;
  errorCode?: number;
}

const VK_ORIGIN = /^https:\/\/([\w-]+\.)*(vk\.com|vk\.ru|vkvideo\.ru)$/;
const STATES: Record<string, PlayerState> = { playing: 'playing', paused: 'paused', ended: 'ended' };
/** Сколько ждём ответа плеера. Ролик, закрытый для других сайтов, не отвечает вовсе */
const ANSWER_MS = 12000;

function parse(data: unknown): VkMessage | null {
  let v = data;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  return v && typeof v === 'object' && typeof (v as VkMessage).event === 'string' ? (v as VkMessage) : null;
}

export function VkPlayer({
  link,
  onManual,
}: {
  link: Extract<Room['link'], { source: 'vk' }>;
  /** Плеер не отвечает странице: остаётся только общий отсчёт */
  onManual: (manual: boolean) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const sync = useRef<Sync | null>(null);
  const live = useRef({ state: 'idle' as PlayerState, time: 0, ad: false });
  const [ready, setReady] = useState(false);
  const [manual, setManual] = useState(false);
  const [needTap, setNeedTap] = useState(false);
  const [ad, setAd] = useState(false);
  const [error, setError] = useState('');
  const [gen, setGen] = useState(0);
  const firstLoad = useRef(true);
  const volume = useCinema((s) => s.filmVolume);
  const src = embedUrl(link);

  const send = (method: string, extra?: Record<string, unknown>) => {
    frame.current?.contentWindow?.postMessage({ method, ...extra }, '*');
  };
  // Реклама и запуск ролика на телефоне часто начинаются только после касания самого плеера.
  const touched = () => {
    noteFilmGesture();
    window.setTimeout(() => sync.current?.poke(), 400);
  };

  useEffect(() => {
    onManual(manual);
  }, [manual, onManual]);

  useEffect(() => {
    let inited = false;
    live.current = { state: 'idle', time: 0, ad: false };
    firstLoad.current = true;
    setReady(false);
    setManual(false);
    setAd(false);
    setError('');

    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !VK_ORIGIN.test(e.origin)) return;
      const m = parse(e.data);
      if (!m) return;
      if (!inited) {
        inited = true;
        setReady(true);
        setManual(false);
      }
      const l = live.current;
      if (typeof m.time === 'number' && Number.isFinite(m.time)) l.time = m.time;
      if (m.state) l.state = STATES[m.state] ?? 'idle';
      if (m.event === 'adStarted') {
        l.ad = true;
        setAd(true);
        // Пока шла реклама, фильм могли поставить на паузу. Тогда после рекламы ролик не должен начаться сам.
        if (useCinema.getState().room?.status !== 'playing') window.setTimeout(() => send('pause'), 300);
      }
      if (m.event === 'adCompleted') {
        l.ad = false;
        setAd(false);
        if (useCinema.getState().room?.status !== 'playing') send('pause');
      }
      if (m.event === 'error') setError('Видео не открылось: ролик недоступен. Вставьте другую ссылку.');
      if (m.event === 'started' || m.event === 'resumed') setError('');
      if (m.event !== 'timeupdate') sync.current?.poke();
    };
    window.addEventListener('message', onMessage);

    // Плеер молчит, пока страница не представится. Повторяем, пока он не загрузится и не ответит.
    const hello = window.setInterval(() => {
      if (inited) clearInterval(hello);
      else send('init');
    }, 400);
    const giveUp = window.setTimeout(() => {
      if (!inited) setManual(true);
    }, ANSWER_MS);

    return () => {
      window.removeEventListener('message', onMessage);
      clearInterval(hello);
      clearTimeout(giveUp);
    };
  }, [link.oid, link.id, link.hash, gen]);

  useEffect(() => {
    if (ready) send('set_volume', { volume: volume / 100 });
  }, [ready, volume]);

  useEffect(() => {
    if (!ready) return;
    const s = startSync(
      {
        state: () => live.current.state,
        time: () => live.current.time,
        play: () => send('play'),
        pause: () => send('pause'),
        seek: (t) => send('seek', { time: Math.max(0, t) }),
        busy: () => live.current.ad,
      },
      setNeedTap,
    );
    sync.current = s;
    const detach = attachPlayer({
      play: () => send('play'),
      pause: () => send('pause'),
      seek: (t) => send('seek', { time: Math.max(0, t) }),
      time: () => live.current.time,
    });
    return () => {
      detach();
      sync.current = null;
      s.stop();
    };
  }, [ready]);

  // Пока идёт реклама или телефон ждёт касания play, плеер должен принимать нажатия.
  // В остальное время щит закрывает ролики ВК: на паузе и в конце они открываются поверх фильма.
  const shield = ready && !manual && !needTap && !ad && !error;

  return (
    <>
      <iframe
        ref={frame}
        key={`${link.oid}_${link.id}_${gen}`}
        title="Плеер ВК Видео"
        src={src}
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onPointerDown={touched}
        onTouchEnd={touched}
        onLoad={() => {
          if (firstLoad.current) {
            firstLoad.current = false;
            return;
          }
          // Плеер ушёл на другой ролик. Возвращаем тот, который смотрят вместе.
          setGen((n) => n + 1);
        }}
      />
      <PlayerShield on={shield} />
      {needTap && !error && (
        <div className="player-hint">Нажмите play на плеере. Если идёт реклама, фильм продолжится сразу после неё</div>
      )}
      {error && <div className="player-error">{error}</div>}
    </>
  );
}
