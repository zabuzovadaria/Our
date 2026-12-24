// Свой плеер: файл с сервера, синхрон как у YouTube, управление поверх видео.
import { useEffect, useRef, useState } from 'react';
import { isNativeApp } from '../../lib/native.ts';
import { mmss } from '../../lib/format.ts';
import { cinemaFilmPlaySrc, cinemaFilmStreamUrl } from '../../lib/cinema-film.ts';
import { errorText, useApp } from '../../state/store.ts';
import { pushRoom, setFilmVolume, useCinema } from '../../state/cinema.ts';
import { attachPlayer, jumpFilm, toggleFilm } from './controls.ts';
import { noteFilmGesture } from './gesture.ts';
import { cinemaFull, toggleCinemaFull } from './full.ts';
import { IconVolume, IconExpand, IconPause, IconPlay, IconShrink } from '../icons.tsx';
import { type PlayerState, type Sync, startSync } from './sync.ts';

function mapState(v: HTMLVideoElement): PlayerState {
  if (v.ended) return 'ended';
  if (v.paused) return 'paused';
  if (v.seeking || v.readyState < 3) return 'buffering';
  return 'playing';
}

export function HostedPlayer({ filmId }: { filmId: string }) {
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
  const [blocked, setBlocked] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const opened = useRef(false);
  const volume = useCinema((s) => s.filmVolume);
  const me = useApp((s) => s.me?.id);
  const room = useCinema((s) => s.room);
  const partnerIn = useCinema((s) => s.partnerIn);
  const bufferingBy = room?.bufferingBy;
  const [muted, setMuted] = useState(false);
  const lastVolume = useRef(40);
  const status = room?.status;
  const stalled = useCinema((s) => s.stalled);
  const playing = status === 'playing';

  // Автопауза передаётся обычной командой pause, понятной и старым клиентам.
  // Ручное управление сбрасывает bufferingBy и отменяет автопродолжение.
  useEffect(() => {
    if (!me || stalled) return;
    const waiting = !ready || buffering || !!error;
    if (playing && waiting && partnerIn) {
      const timer = window.setTimeout(() => {
        const c = useCinema.getState();
        const el = video.current;
        if (!el || !room || !c.partnerIn || c.room !== room || c.stalled || el.ended) return;
        const t = ready && !el.seeking ? el.currentTime : room.t;
        void pushRoom({ status: 'paused', t, bufferingBy: me });
      }, 350);
      return () => clearTimeout(timer);
    }
    if (!waiting && bufferingBy === me && !playing) {
      const timer = window.setTimeout(() => {
        const { room, stalled } = useCinema.getState();
        if (!stalled && room?.bufferingBy === me && (video.current?.readyState ?? 0) >= 3)
          void pushRoom({ status: 'playing', t: room.t });
      }, 250);
      return () => clearTimeout(timer);
    }
  }, [me, room, partnerIn, playing, bufferingBy, stalled, buffering, ready, error, filmId]);

  const bumpUi = () => {
    setUi(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setUi(false), 3200);
  };

  const markOpened = () => {
    if (opened.current) return;
    opened.current = true;
    setError('');
    setReady(true);
  };

  useEffect(() => {
    let dead = false;
    opened.current = false;
    setReady(false);
    setError('');
    setBlocked(false);
    setBuffering(false);
    setNeedTap(false);
    scrub.current = false;
    setDuration(0);
    setTime(0);
    setSrc('');
    // Браузер передаёт cookie сам. Для WebView сохраняем отдельный билет.
    const source = isNativeApp() ? cinemaFilmPlaySrc(filmId) : Promise.resolve(cinemaFilmStreamUrl(filmId));
    void source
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
  }, [filmId, reloadNonce]);

  useEffect(() => {
    if (!buffering || (!playing && bufferingBy !== me) || stalled || error || blocked) return;
    const timeout = window.setTimeout(() => {
      if ((video.current?.readyState ?? 0) < 3) setError('Видео не загружается. Проверьте подключение и повторите попытку.');
    }, 30_000);
    return () => clearTimeout(timeout);
  }, [buffering, playing, stalled, error, blocked, bufferingBy, me]);

  useEffect(() => {
    if (!src) return;
    const loadTimer = window.setTimeout(() => {
      if (!opened.current) {
        setError('Фильм долго открывается. Лучше MP4 (H.264). Нажмите «Повторить» или попросите перезагрузить файл.');
      }
    }, 35_000);
    return () => window.clearTimeout(loadTimer);
  }, [src]);

  useEffect(() => {
    const el = video.current;
    if (!el || !src) return;
    if (volume > 0) lastVolume.current = volume;
    el.muted = volume === 0;
    setMuted(el.muted);
    try { el.volume = Math.min(1, Math.max(0, volume / 100)); } catch { /* системная громкость */ }
  }, [src, volume, ready]);

  useEffect(() => {
    if (!ready) return;
    const el = video.current;
    if (!el) return;
    const onTime = () => {
      if (!scrub.current) setTime(el.currentTime || 0);
    };
    el.addEventListener('timeupdate', onTime);
    return () => el.removeEventListener('timeupdate', onTime);
  }, [ready, filmId]);

  useEffect(() => {
    if (!ready) return;
    const el = video.current;
    if (!el) return;
    const adapter = {
      state: () => mapState(el),
      time: () => el.currentTime || 0,
      play: () => playLocal(el),
      pause: () => el.pause(),
      seek: (t: number) => {
        el.currentTime = t;
      },
    };
    const s = startSync(adapter, setNeedTap);
    sync.current = s;
    const detach = attachPlayer({
      play: () => playLocal(el),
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
  }, [ready, filmId]);

  function playLocal(el: HTMLVideoElement) {
    if (useCinema.getState().filmVolume > 0) el.muted = false;
    void el.play().catch((e) => {
      if (el !== video.current) return;
      if (e.name === 'NotAllowedError') {
        setBlocked(true);
        const c = useCinema.getState();
        if (c.partnerIn && c.room?.status === 'playing') void pushRoom({ status: 'paused', t: el.currentTime });
      }
      else if (e.name !== 'AbortError') setError('Не удалось запустить фильм. Нажмите «Повторить».');
    });
  }

  const resumeHere = playing && (blocked || needTap);
  const onVideoTap = () => {
    noteFilmGesture();
    bumpUi();
    const el = video.current;
    if (stalled || !src || !el || error) return;
    if (!ready || (resumeHere && el.paused)) {
      // При запрете автозапуска первое касание запускает видео только здесь.
      playLocal(el);
      if (!playing) void pushRoom({ status: 'playing', t: el.currentTime || 0 });
      return;
    }
    if (el.ended) {
      el.currentTime = 0;
      playLocal(el);
      void pushRoom({ status: 'playing', t: 0 });
      return;
    }
    toggleFilm();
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
        key={src || filmId}
        className="player-video"
        src={src || undefined}
        playsInline
        preload="auto"
        onVolumeChange={(e) => setMuted(e.currentTarget.muted || e.currentTarget.volume === 0)}
        onWaiting={() => setBuffering(true)}
        onSeeking={() => setBuffering(true)}
        onSeeked={(e) => setBuffering(e.currentTarget.readyState < 3)}
        onPlaying={() => { bumpUi(); setBuffering(false); setBlocked(false); setNeedTap(false); markOpened(); }}
        onEnded={(e) => {
          const room = useCinema.getState().room;
          if (room?.status === 'playing') void pushRoom({ status: 'paused', t: e.currentTarget.currentTime });
          setUi(true);
        }}
        onLoadedMetadata={(e) => {
          setBuffering(e.currentTarget.readyState < 3);
          markOpened();
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
        }}
        onLoadedData={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
          markOpened();
        }}
        onCanPlay={(e) => {
          setBuffering(false);
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
          markOpened();
        }}
        onError={(e) => {
          if (!src) return;
          const code = e.currentTarget.error?.code;
          const direct = cinemaFilmStreamUrl(filmId);
          if (src !== direct && !opened.current && (code === 2 || code === 4)) {
            setSrc(direct);
            return;
          }
          opened.current = true;
          if (code === 4) setError('Этот формат не поддерживается. Загрузите MP4 (H.264).');
          else setError('Фильм не открылся. Нажмите «Повторить» или проверьте сеть.');
        }}
      />
      <button
        type="button"
        className={`player-video-hit ${ui || !playing || resumeHere ? 'under-osd' : ''}`}
        aria-label="Пауза или воспроизведение"
        onClick={onVideoTap}
      />
      {!error && !ready && !bufferingBy && <div className="player-hint player-hint-float">{src ? 'Загружаем фильм…' : 'Подключаем к серверу…'}</div>}
      {bufferingBy && !error && <div className="player-hint player-hint-float">
        {bufferingBy === me ? 'Подгружаем видео для вас…' : 'Ждём загрузки у собеседника…'}
      </div>}
      {buffering && playing && !stalled && ready && !error && !resumeHere &&
        <div className="player-hint player-hint-float">Подгружаем видео…</div>}
      {(resumeHere || blocked) && !bufferingBy && !error && <div className="player-hint player-hint-float">Нажмите ▶ для запуска со звуком</div>}
      {error && (
        <div className="player-error">
          {error}
          <button type="button" className="btn primary" style={{ marginTop: 12 }} onClick={() => setReloadNonce((n) => n + 1)}>
            Повторить
          </button>
        </div>
      )}
      {!error && ready && !bufferingBy && !blocked && !needTap && (ui || !playing || muted || resumeHere || !volume) &&
        <button type="button" className="film-audio" aria-label={muted || !volume ? 'Включить звук фильма' : 'Выключить звук фильма'}
          onClick={() => {
            const el = video.current;
            if (!el) return;
            bumpUi();
            if (muted || !volume) {
              setFilmVolume(volume || lastVolume.current);
              el.muted = false;
              try { el.volume = (volume || lastVolume.current) / 100; } catch { /* системная громкость */ }
              if (playing && el.paused) playLocal(el);
            } else setFilmVolume(0);
          }}>
          <IconVolume size={18} />{muted || !volume ? 'Включить звук' : volume + '%'}
        </button>}
      <div
        className={`player-osd ${ui || !playing || resumeHere ? 'show' : ''}`}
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
          onLostPointerCapture={() => { scrub.current = false; }}
          onPointerCancel={() => { scrub.current = false; }}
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
            disabled={stalled || !src || !!error}
            onClick={onVideoTap}
            aria-label={playing && !resumeHere ? 'Пауза' : 'Смотреть'}
          >
            {playing && !resumeHere ? <IconPause size={28} /> : <IconPlay size={28} />}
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