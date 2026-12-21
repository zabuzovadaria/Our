// Плеер ВК. Если страница может управлять им, play и пауза синхронизируются сами.
import { useEffect, useRef, useState } from 'react';
import { embedUrl } from '../../lib/links.ts';
import { socket } from '../../lib/socket.ts';
import { type Room, notePlayerTime, pushRoom, useCinema } from '../../state/cinema.ts';
import { app } from '../../state/store.ts';

interface VkPlayerApi {
  play(): void;
  pause(): void;
  seek(time: number): void;
  getCurrentTime(): number;
  getState(): string;
  on(event: string, listener: () => void): void;
  destroy?: () => void;
}

interface VkApi {
  VideoPlayer(frame: HTMLIFrameElement): VkPlayerApi;
}

declare global {
  interface Window {
    VK?: VkApi;
  }
}

const DRIFT = 1.5;

let apiLoading: Promise<VkApi> | null = null;

function loadApi(): Promise<VkApi> {
  apiLoading ??= new Promise<VkApi>((resolve, reject) => {
    if (window.VK?.VideoPlayer) {
      resolve(window.VK);
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://vk.com/js/api/videoplayer.js';
    s.async = true;
    s.onload = () => {
      if (window.VK?.VideoPlayer) resolve(window.VK);
      else {
        apiLoading = null;
        reject(new Error('vk'));
      }
    };
    s.onerror = () => {
      apiLoading = null;
      reject(new Error('vk'));
    };
    document.head.append(s);
  });
  return apiLoading;
}

function targetTime(room: Room): number {
  return room.status === 'playing' ? room.t + Math.max(0, socket.serverNow() - room.at) / 1000 : room.t;
}

export function VkPlayer({
  link,
  onManual,
}: {
  link: Extract<Room['link'], { source: 'vk' }>;
  onManual: (manual: boolean) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const player = useRef<VkPlayerApi | null>(null);
  const [ready, setReady] = useState(false);
  const [manual, setManual] = useState(false);
  const quietUntil = useRef(0);
  const sent = useRef({ t: 0, at: 0, status: '' });
  const localPlayAt = useRef(0);
  const wasPlaying = useRef(false);

  const hush = () => {
    quietUntil.current = Date.now() + 900;
  };
  const quiet = () => Date.now() < quietUntil.current;

  useEffect(() => {
    onManual(manual);
  }, [manual, onManual]);

  useEffect(() => {
    let dead = false;
    setReady(false);
    setManual(false);
    const el = frame.current;
    if (!el) return;
    void loadApi().then(
      (VK) => {
        if (dead || !frame.current) return;
        const p = VK.VideoPlayer(frame.current);
        player.current = p;
        const publish = (status: 'playing' | 'paused') => {
          if (dead || quiet() || useCinema.getState().stalled) return;
          const room = useCinema.getState().room;
          if (!room) return;
          const t = p.getCurrentTime();
          notePlayerTime(t);
          sent.current = { t, at: Date.now(), status };
          void pushRoom({ status, t, host: app().me?.id ?? room.host });
        };
        p.on('inited', () => {
          if (!dead) setReady(true);
        });
        window.setTimeout(() => {
          if (!dead) setReady(true);
        }, 1200);
        p.on('started', () => {
          localPlayAt.current = Date.now();
          publish('playing');
        });
        p.on('resumed', () => {
          localPlayAt.current = Date.now();
          publish('playing');
        });
        p.on('paused', () => publish('paused'));
        p.on('ended', () => publish('paused'));
        p.on('timeupdate', () => notePlayerTime(p.getCurrentTime()));
        p.on('error', () => {
          if (!dead) setManual(true);
        });
        window.setTimeout(() => {
          if (!dead && !player.current) setManual(true);
        }, 8000);
      },
      () => {
        if (!dead) setManual(true);
      },
    );
    return () => {
      dead = true;
      try {
        player.current?.destroy?.();
      } catch {
        // плеер уже убран
      }
      player.current = null;
    };
  }, [link.oid, link.id, link.hash]);

  useEffect(() => {
    if (!ready || manual) return;
    const sync = () => {
      const p = player.current;
      const room = useCinema.getState().room;
      if (!p || !room || !useCinema.getState().joined) return;
      const state = p.getState();
      const cur = p.getCurrentTime();
      notePlayerTime(cur);
      const stalled = useCinema.getState().stalled;
      const me = app().me?.id;

      if (stalled) {
        if (state === 'playing') {
          hush();
          p.pause();
        }
        return;
      }

      if (room.status === 'playing') {
        const target = targetTime(room);
        if (state !== 'playing') {
          hush();
          p.seek(target);
          p.play();
        } else if (Math.abs(cur - target) > DRIFT) {
          hush();
          p.seek(target);
        }
        if (room.host === me && state === 'playing') {
          const s = sent.current;
          const expected = s.status === 'playing' ? s.t + (Date.now() - s.at) / 1000 : cur;
          if (Math.abs(cur - expected) > 1.2 || Date.now() - s.at > 4000) {
            sent.current = { t: cur, at: Date.now(), status: 'playing' };
            void pushRoom({ status: 'playing', t: cur });
          }
        }
        return;
      }

      const playingNow = state === 'playing';
      if (playingNow && !wasPlaying.current) localPlayAt.current = Date.now();
      wasPlaying.current = playingNow;
      if (playingNow) {
        if (Date.now() - localPlayAt.current < 1200) {
          sent.current = { t: cur, at: Date.now(), status: 'playing' };
          void pushRoom({ status: 'playing', t: cur, host: me ?? room.host });
        } else {
          hush();
          p.pause();
        }
      }
      if (room.status === 'paused' && Math.abs(cur - room.t) > DRIFT) {
        hush();
        p.seek(room.t);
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
  }, [ready, manual]);

  return (
    <iframe
      ref={frame}
      key={`${link.oid}_${link.id}`}
      title="Плеер ВК Видео"
      src={embedUrl(link)}
      allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}
