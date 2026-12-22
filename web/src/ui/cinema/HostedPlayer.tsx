// Свой плеер: файл с вашего сервера, синхрон как у YouTube.
import { useEffect, useRef, useState } from 'react';
import { cinemaFilmStreamUrl } from '../../lib/cinema-film.ts';
import { type Room, useCinema } from '../../state/cinema.ts';
import { attachPlayer } from './controls.ts';
import { noteFilmGesture } from './gesture.ts';
import { type PlayerState, type Sync, startSync } from './sync.ts';

function mapState(v: HTMLVideoElement): PlayerState {
  if (v.ended) return 'ended';
  if (v.paused) return 'paused';
  if (v.seeking || v.readyState < 3) return 'buffering';
  return 'playing';
}

export function HostedPlayer({ link }: { link: Extract<Room['link'], { source: 'file' }> }) {
  const video = useRef<HTMLVideoElement>(null);
  const sync = useRef<Sync | null>(null);
  const [needTap, setNeedTap] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const volume = useCinema((s) => s.filmVolume);
  const src = cinemaFilmStreamUrl(link.filmId);

  useEffect(() => {
    setReady(false);
    setError('');
    const el = video.current;
    if (!el) return;
    el.load();
  }, [link.filmId, src]);

  useEffect(() => {
    const el = video.current;
    if (!el || !ready) return;
    el.volume = Math.min(1, Math.max(0, volume / 100));
  }, [ready, volume]);

  useEffect(() => {
    if (!ready) return;
    const el = video.current;
    if (!el) return;
    const adapter = {
      state: () => mapState(el),
      time: () => el.currentTime || 0,
      play: () => el.play().catch(() => {}),
      pause: () => el.pause(),
      seek: (t: number) => {
        el.currentTime = t;
      },
    };
    const s = startSync(adapter, setNeedTap);
    sync.current = s;
    const detach = attachPlayer({
      play: () => el.play().catch(() => {}),
      pause: () => el.pause(),
      seek: (t) => {
        el.currentTime = t;
      },
      time: () => el.currentTime || 0,
    });
    const poke = () => sync.current?.poke();
    el.addEventListener('play', poke);
    el.addEventListener('pause', poke);
    el.addEventListener('seeking', poke);
    el.addEventListener('waiting', poke);
    el.addEventListener('canplay', poke);
    return () => {
      detach();
      sync.current = null;
      s.stop();
      el.removeEventListener('play', poke);
      el.removeEventListener('pause', poke);
      el.removeEventListener('seeking', poke);
      el.removeEventListener('waiting', poke);
      el.removeEventListener('canplay', poke);
    };
  }, [ready, link.filmId]);

  return (
    <>
      <video
        ref={video}
        key={link.filmId}
        className="player-video"
        src={src}
        playsInline
        preload="metadata"
        onLoadedMetadata={() => setReady(true)}
        onError={() => setError('Фильм не открылся. Проверьте сеть или загрузите файл снова.')}
        onPointerDown={() => {
          noteFilmGesture();
          window.setTimeout(() => sync.current?.poke(), 400);
        }}
      />
      {needTap && !error && <div className="player-hint">Нажмите «Смотреть» или коснитесь видео</div>}
      {error && <div className="player-error">{error}</div>}
    </>
  );
}