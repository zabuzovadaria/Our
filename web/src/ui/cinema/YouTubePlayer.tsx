// Плеер YouTube. Play, пауза и перемотка любого из двоих повторяются у второго сами.
import { useEffect, useRef, useState } from 'react';
import { embedUrl } from '../../lib/links.ts';
import { type Room, pushRoom, useCinema } from '../../state/cinema.ts';
import { attachPlayer } from './controls.ts';
import { noteFilmGesture } from './gesture.ts';
import { PlayerShield } from './PlayerShield.tsx';
import { type PlayerState, type Sync, startSync } from './sync.ts';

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

/** Коды состояния плеера YouTube: -1 не запускался, 5 готов к запуску */
const STATES: Record<number, PlayerState> = { 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering' };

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

export function YouTubePlayer({ link }: { link: Extract<Room['link'], { source: 'youtube' }> }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const sync = useRef<Sync | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [needTap, setNeedTap] = useState(false);
  const volume = useCinema((s) => s.filmVolume);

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
              const room = useCinema.getState().room;
              const title = player.current?.getVideoData?.().title;
              if (title && room && !room.title) void pushRoom({ title, at: room.at });
            },
            // Любое нажатие на плеере сверяется с комнатой сразу, без ожидания таймера.
            onStateChange: () => sync.current?.poke(),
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
    const p = () => player.current;
    const s = startSync(
      {
        state: () => STATES[p()?.getPlayerState() ?? -1] ?? 'idle',
        time: () => p()?.getCurrentTime() || 0,
        play: () => p()?.playVideo(),
        pause: () => p()?.pauseVideo(),
        seek: (t) => p()?.seekTo(t, true),
      },
      setNeedTap,
    );
    sync.current = s;
    const detach = attachPlayer({
      play: () => p()?.playVideo(),
      pause: () => p()?.pauseVideo(),
      seek: (t) => p()?.seekTo(t, true),
      time: () => p()?.getCurrentTime() || 0,
    });
    return () => {
      detach();
      sync.current = null;
      s.stop();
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
        onPointerDown={() => {
          noteFilmGesture();
          window.setTimeout(() => sync.current?.poke(), 400);
        }}
      />
      <PlayerShield on={ready && !needTap && !error} />
      {needTap && !error && <div className="player-hint">Нажмите play на плеере, чтобы смотреть вместе</div>}
      {error && <div className="player-error">{error}</div>}
    </>
  );
}
