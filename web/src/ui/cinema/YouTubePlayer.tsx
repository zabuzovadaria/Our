// Плеер YouTube. Ведущий — источник правды: его play, пауза и перемотка повторяются у второго.
import { useEffect, useRef, useState } from 'react';
import { embedUrl } from '../../lib/links.ts';
import { socket } from '../../lib/socket.ts';
import { type Room, pushRoom, useCinema } from '../../state/cinema.ts';
import { app, toast } from '../../state/store.ts';

interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getPlayerState(): number;
  setVolume(v: number): void;
  getVideoData(): { title?: string };
  destroy(): void;
}

interface YTApi {
  Player: new (
    el: HTMLElement,
    opts: {
      events: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTApi;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const PLAYING = 1;
const PAUSED = 2;
const ENDED = 0;
const BUFFERING = 3;
/** Допустимое расхождение, секунды */
const DRIFT = 1.5;

let apiLoading: Promise<YTApi> | null = null;

function loadApi(): Promise<YTApi> {
  apiLoading ??= new Promise<YTApi>((resolve, reject) => {
    if (window.YT?.Player) {
      resolve(window.YT);
      return;
    }
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      if (window.YT) resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      apiLoading = null;
      reject(new Error('youtube'));
    };
    document.head.append(s);
  });
  return apiLoading;
}

/** Где сейчас должен быть ролик по состоянию комнаты. */
function targetTime(room: Room): number {
  return room.status === 'playing' ? room.t + Math.max(0, socket.serverNow() - room.at) / 1000 : room.t;
}

export function YouTubePlayer({ link }: { link: Extract<Room['link'], { source: 'youtube' }> }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [needTap, setNeedTap] = useState(false);
  const volume = useCinema((s) => s.filmVolume);
  const nagAt = useRef(0);
  /** Что ведущий отправил последним: по этому видно перемотку. */
  const sent = useRef({ t: 0, at: 0, status: '' });

  const isHost = (): boolean => useCinema.getState().room?.host === app().me?.id;

  useEffect(() => {
    let dead = false;
    setReady(false);
    setError('');
    void loadApi().then(
      (YT) => {
        if (dead || !frame.current) return;
        player.current = new YT.Player(frame.current, {
          events: {
            onReady: () => {
              if (dead) return;
              setReady(true);
              const p = player.current;
              const room = useCinema.getState().room;
              const title = p?.getVideoData?.().title;
              if (title && room && !room.title && isHost()) void pushRoom({ title, at: room.at });
            },
            onStateChange: (e) => {
              if (dead) return;
              const p = player.current;
              const room = useCinema.getState().room;
              if (!p || !room) return;
              if (e.data === PLAYING) setNeedTap(false);
              if (!isHost()) {
                // Второй нажал паузу сам: ведущий всё равно источник правды.
                if (e.data === PAUSED && room.status === 'playing' && Date.now() - nagAt.current > 15_000) {
                  nagAt.current = Date.now();
                  const host = app().partner?.name ?? 'партнёр';
                  toast(`Ведёт ${host}. Нажмите «Вести мне», чтобы управлять просмотром`, 4500);
                }
                return;
              }
              if (e.data === PLAYING || e.data === PAUSED || e.data === ENDED) {
                const status = e.data === PLAYING ? 'playing' : 'paused';
                const t = p.getCurrentTime();
                sent.current = { t, at: Date.now(), status };
                void pushRoom({ status, t });
              }
            },
            onError: (e) => {
              if (dead) return;
              setError(
                e.data === 101 || e.data === 150
                  ? 'Автор запретил показывать это видео на других сайтах. Вставьте другую ссылку.'
                  : 'Видео не открылось: ссылка неверная или ролик недоступен. Вставьте другую ссылку.',
              );
            },
          },
        });
      },
      () => !dead && setError('Плеер YouTube не загрузился. Проверьте сеть.'),
    );
    return () => {
      dead = true;
      try {
        player.current?.destroy();
      } catch {
        // плеер уже убран
      }
      player.current = null;
    };
  }, [link.videoId]);

  useEffect(() => {
    if (ready) player.current?.setVolume(volume);
  }, [ready, volume]);

  // Сверка времени. Ведущий раз в несколько секунд сообщает, где он. Второй подтягивается.
  useEffect(() => {
    if (!ready) return;
    let tries = 0;
    const sync = () => {
      const p = player.current;
      const room = useCinema.getState().room;
      if (!p || !room || !useCinema.getState().joined) return;
      const state = p.getPlayerState();
      const cur = p.getCurrentTime();

      if (isHost()) {
        if (state !== PLAYING) return;
        const s = sent.current;
        const expected = s.status === 'playing' ? s.t + (Date.now() - s.at) / 1000 : cur;
        // Перемотка видна сразу, обычная сверка уходит раз в 4 секунды.
        if (Math.abs(cur - expected) > 1.2 || Date.now() - s.at > 4000) {
          sent.current = { t: cur, at: Date.now(), status: 'playing' };
          void pushRoom({ status: 'playing', t: cur });
        }
        return;
      }

      const target = targetTime(room);
      if (room.status === 'playing') {
        if (state !== PLAYING && state !== BUFFERING) {
          p.seekTo(target, true);
          p.playVideo();
          // Телефон не дал запустить ролик без касания.
          if (++tries >= 2) setNeedTap(true);
        } else {
          tries = 0;
          if (Math.abs(cur - target) > DRIFT) p.seekTo(target, true);
        }
      } else if (room.status === 'paused') {
        tries = 0;
        if (state === PLAYING || state === BUFFERING) p.pauseVideo();
        if (Math.abs(cur - room.t) > DRIFT) p.seekTo(room.t, true);
      }
    };
    sync();
    const timer = window.setInterval(sync, 1000);
    // Событие ведущего применяется сразу, не дожидаясь таймера.
    const off = useCinema.subscribe((s, prev) => {
      if (s.room !== prev.room) sync();
    });
    return () => {
      clearInterval(timer);
      off();
    };
  }, [ready]);

  return (
    <>
      <iframe
        ref={frame}
        key={link.videoId}
        title="Плеер YouTube"
        src={embedUrl(link)}
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen; screen-wake-lock"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
      {needTap && !error && <div className="player-hint">Нажмите play на плеере, чтобы смотреть вместе</div>}
      {error && <div className="player-error">{error}</div>}
    </>
  );
}
