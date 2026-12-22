// Свой плеер: файл с сервера, синхрон как у YouTube, управление поверх видео.
import { useEffect, useRef, useState } from 'react';
import { mmss } from '../../lib/format.ts';
import { cinemaFilmPlaySrc } from '../../lib/cinema-film.ts';
import { errorText } from '../../state/store.ts';
import { type Room, pushRoom, useCinema } from '../../state/cinema.ts';
import { attachPlayer, jumpFilm, toggleFilm } from './controls.ts';
import { noteFilmGesture } from './gesture.ts';
import { cinemaFull, toggleCinemaFull } from './full.ts';
import { IconExpand, IconPause, IconPlay, IconShrink } from '../icons.tsx';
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
  const hideTimer = useRef(0);
  const scrub = useRef(false);
  const [needTap, setNeedTap] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [ui, setUi] = useState(true);
  const [src, setSrc] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);
  const opened = useRef(false);
  const volume = useCinema((s) => s.filmVolume);
  const status = useCinema((s) => s.room?.status);
  const stalled = useCinema((s) => s.stalled);
  const playing = status === 'playing';

  const bumpUi = () => {
    setUi(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setUi(false), 3200);
  };

  const markOpened = () => {
    if (opened.current) return;
    opened.current = true;
    setReady(true);
  };

  useEffect(() => {
    let dead = false;
    opened.current = false;
    setReady(false);
    setError('');
    setDuration(0);
    setTime(0);
    setSrc('');
    void cinemaFilmPlaySrc(link.filmId)
      .then((url) => {
        if (!dead) setSrc(url);
      })
      .catch((e) => {
        if (!dead) setError(errorText(e, 'Фильм не открылся. Проверьте сеть или попросите загрузить снова.'));
      });
    bumpUi();
    return () => {
      dead = true;
      window.clearTimeout(hideTimer.current);
    };
  }, [link.filmId, reloadNonce]);

  useEffect(() => {
    if (!src) return;
    opened.current = false;
    setReady(false);
    const loadTimer = window.setTimeout(() => {
      if (!opened.current) {
        setError('Фильм долго открывается. Лучше MP4 (H.264). Нажмите «Повторить» или попросите перезагрузить файл.');
      }
    }, 35_000);
    return () => window.clearTimeout(loadTimer);
  }, [src]);

  useEffect(() => {
    const el = video.current;
    if (!el || !ready) return;
    el.volume = Math.min(1, Math.max(0, volume / 100));
  }, [ready, volume]);

  useEffect(() => {
    if (!ready) return;
    const el = video.current;
    if (!el) return;
    const onTime = () => {
      if (!scrub.current) setTime(el.currentTime || 0);
    };
    el.addEventListener('timeupdate', onTime);
    return () => el.removeEventListener('timeupdate', onTime);
  }, [ready, link.filmId]);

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

  const onVideoTap = () => {
    noteFilmGesture();
    bumpUi();
    if (stalled) return;
    void toggleFilm();
    window.setTimeout(() => sync.current?.poke(), 300);
  };

  const seekAbsolute = (t: number) => {
    const el = video.current;
    if (!el) return;
    el.currentTime = t;
    setTime(t);
    noteFilmGesture();
    const room = useCinema.getState().room;
    if (room) void pushRoom({ status: room.status, t });
  };

  return (
    <div className="player-hosted">
      <video
        ref={video}
        key={link.filmId}
        className="player-video"
        src={src || undefined}
        playsInline
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onLoadedData={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
          markOpened();
        }}
        onCanPlay={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
          markOpened();
        }}
        onError={(e) => {
          const code = e.currentTarget.error?.code;
          if (code === 4) setError('Этот формат не поддерживается. Загрузите MP4 (H.264).');
          else setError('Фильм не открылся. Нажмите «Повторить» или проверьте сеть.');
        }}
      />
      <button
        type="button"
        className={`player-video-hit ${ui ? 'under-osd' : ''}`}
        aria-label="Пауза или воспроизведение"
        onClick={onVideoTap}
      />
      {!error && !ready && <div className="player-hint player-hint-float">{src ? 'Загружаем фильм…' : 'Подключаем к серверу…'}</div>}
      {needTap && !error && ui && <div className="player-hint player-hint-float">Нажмите ▶ на панели</div>}
      {error && (
        <div className="player-error">
          {error}
          <button type="button" className="btn primary" style={{ marginTop: 12 }} onClick={() => setReloadNonce((n) => n + 1)}>
            Повторить
          </button>
        </div>
      )}
      <div
        className={`player-osd ${ui ? 'show' : ''}`}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerMove={bumpUi}
      >
        <input
          type="range"
          className="player-seek"
          min={0}
          max={1000}
          value={duration ? Math.round((time / duration) * 1000) : 0}
          disabled={!duration || stalled}
          aria-label="Позиция в фильме"
          onPointerDown={() => {
            scrub.current = true;
            bumpUi();
          }}
          onPointerUp={() => {
            scrub.current = false;
          }}
          onChange={(e) => {
            if (!duration) return;
            const t = (Number(e.target.value) / 1000) * duration;
            seekAbsolute(t);
            bumpUi();
          }}
        />
        <div className="player-osd-row">
          <button
            type="button"
            className="player-osd-btn main"
            disabled={stalled}
            onClick={() => {
              noteFilmGesture();
              bumpUi();
              void toggleFilm();
            }}
            aria-label={playing ? 'Пауза' : 'Смотреть'}
          >
            {playing ? <IconPause size={28} /> : <IconPlay size={28} />}
          </button>
          <button
            type="button"
            className="player-osd-btn"
            disabled={stalled || status === 'waiting'}
            onClick={() => {
              bumpUi();
              jumpFilm(-10);
            }}
            aria-label="Назад 10 секунд"
          >
            −10
          </button>
          <button
            type="button"
            className="player-osd-btn"
            disabled={stalled || status === 'waiting'}
            onClick={() => {
              bumpUi();
              jumpFilm(10);
            }}
            aria-label="Вперёд 10 секунд"
          >
            +10
          </button>
          <span className="player-osd-time">
            {mmss(time)} / {duration ? mmss(duration) : '—:—'}
          </span>
          <button
            type="button"
            className="player-osd-btn"
            onClick={() => {
              bumpUi();
              toggleCinemaFull();
            }}
            aria-label={cinemaFull() ? 'Выйти из полного экрана' : 'Полный экран'}
          >
            {cinemaFull() ? <IconShrink size={22} /> : <IconExpand size={22} />}
          </button>
        </div>
      </div>
    </div>
  );
}