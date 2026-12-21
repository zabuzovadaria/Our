// Плеер YouTube. Play, пауза и перемотка любого из двоих повторяются у второго сами.
import { useEffect, useRef, useState } from 'react';
import { embedUrl } from '../../lib/links.ts';
import { socket } from '../../lib/socket.ts';
import { type Room, notePlayerTime, pushRoom, useCinema } from '../../state/cinema.ts';
import { app } from '../../state/store.ts';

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
  const quietUntil = useRef(0);
  const sent = useRef({ t: 0, at: 0, status: '' });
  const localPlayAt = useRef(0);
  const wasPlaying = useRef(false);

  const hush = () => {
    quietUntil.current = Date.now() + 900;
  };
  const quiet = () => Date.now() < quietUntil.current;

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
              if (title && room && !room.title) void pushRoom({ title, at: room.at });
            },
            onStateChange: (e) => {
              if (dead) return;
              if (e.data === PLAYING) setNeedTap(false);
              if (quiet()) return;
              const p = player.current;
              const room = useCinema.getState().room;
              if (!p || !room || useCinema.getState().stalled) return;
              if (e.data === PLAYING) {
                localPlayAt.current = Date.now();
              }
              if (e.data === PLAYING || e.data === PAUSED || e.data === ENDED) {
                const status = e.data === PLAYING ? 'playing' : 'paused';
                const t = p.getCurrentTime();
                notePlayerTime(t);
                sent.current = { t, at: Date.now(), status };
                void pushRoom({ status, t, host: app().me?.id ?? room.host });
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

  useEffect(() => {
    if (!ready) return;
    let tries = 0;
    const sync = () => {
      const p = player.current;
      const room = useCinema.getState().room;
      if (!p || !room || !useCinema.getState().joined) return;
      const state = p.getPlayerState();
      const cur = p.getCurrentTime();
      notePlayerTime(cur);
      if (state === PLAYING) setNeedTap(false);
      const stalled = useCinema.getState().stalled;
      const me = app().me?.id;

      if (stalled) {
        if (state === PLAYING || state === BUFFERING) {
          hush();
          p.pauseVideo();
        }
        return;
      }

      if (room.status === 'playing') {
        const target = targetTime(room);
        if (state !== PLAYING && state !== BUFFERING) {
          hush();
          p.seekTo(target, true);
          p.playVideo();
          if (++tries >= 2) setNeedTap(true);
        } else {
          tries = 0;
          if (Math.abs(cur - target) > DRIFT) {
            hush();
            p.seekTo(target, true);
          }
        }
        // Кто последним запустил ролик, раз в несколько секунд сверяет время для второго.
        if (room.host === me && state === PLAYING) {
          const s = sent.current;
          const expected = s.status === 'playing' ? s.t + (Date.now() - s.at) / 1000 : cur;
          if (Math.abs(cur - expected) > 1.2 || Date.now() - s.at > 4000) {
            sent.current = { t: cur, at: Date.now(), status: 'playing' };
            void pushRoom({ status: 'playing', t: cur });
          }
        }
        return;
      }

      tries = 0;
      const playingNow = state === PLAYING || state === BUFFERING;
      if (playingNow && !wasPlaying.current) localPlayAt.current = Date.now();
      wasPlaying.current = playingNow;
      if (playingNow) {
        // Локальный play публикуем сами: иначе цикл синка сразу ставит ролик обратно на паузу.
        if (Date.now() - localPlayAt.current < 1200) {
          sent.current = { t: cur, at: Date.now(), status: 'playing' };
          void pushRoom({ status: 'playing', t: cur, host: me ?? room.host });
        } else {
          hush();
          p.pauseVideo();
        }
      }
      if (room.status === 'paused' && Math.abs(cur - room.t) > DRIFT) {
        hush();
        p.seekTo(room.t, true);
      }
    };
    sync();
    const timer = window.setInterval(sync, 1000);
    const off = useCinema.subscribe((s, prev) => {
      if (s.room !== prev.room || s.stalled !== prev.stalled) sync();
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
