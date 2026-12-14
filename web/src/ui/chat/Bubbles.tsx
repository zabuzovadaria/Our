// Голосовое и кружок в ленте.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { mmss } from '../../lib/format.ts';
import { setChatStageInsets } from '../../lib/stageInsets.ts';
import { type ChatMessage, markListened } from '../../state/chat.ts';
import { loadDecrypted } from '../../state/media.ts';
import { claimPlayback, cycleRate, releasePlayback, seekVoice, toggleVoice, usePlayer } from '../../state/player.ts';
import { toast } from '../../state/store.ts';
import { useObjectUrl } from '../common.tsx';
import { IconPause, IconPlay } from '../icons.tsx';

const rateLabel = (r: number): string => `${String(r).replace('.', ',')}×`;

export function VoiceBubble({
  m,
  media,
  mime,
  dur,
  wave,
}: {
  m: ChatMessage;
  media: string;
  mime: string;
  dur: number;
  wave: number[];
}) {
  const active = usePlayer((s) => s.id === m.id);
  const playing = usePlayer((s) => s.id === m.id && s.playing);
  const loading = usePlayer((s) => s.id === m.id && s.loading);
  const pos = usePlayer((s) => (s.id === m.id ? s.pos : 0));
  const rate = usePlayer((s) => s.rate);
  const total = Math.max(0.1, dur);
  const frac = active ? Math.min(1, pos / total) : 0;
  const bars = wave.length ? wave : new Array<number>(40).fill(4);

  return (
    <div className="voice">
      <button
        type="button"
        className="voice-play"
        aria-label={playing ? 'Пауза' : 'Слушать голосовое'}
        onClick={() => void toggleVoice({ id: m.id, media, mime })}
      >
        {loading ? <span className="spinner small" /> : playing ? <IconPause size={22} /> : <IconPlay size={22} />}
        {!m.listenedAt && <span className="unheard" title="Не прослушано" />}
      </button>
      <div className="voice-main">
        <div
          className="voice-wave"
          role="slider"
          aria-label="Перемотка"
          aria-valuemin={0}
          aria-valuemax={Math.round(total)}
          aria-valuenow={Math.round(pos)}
          tabIndex={0}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
            if (active) seekVoice(m.id, f, total);
            else void toggleVoice({ id: m.id, media, mime });
          }}
          onKeyDown={(e) => {
            if (!active) return;
            if (e.key === 'ArrowRight') seekVoice(m.id, Math.min(1, frac + 0.05), total);
            if (e.key === 'ArrowLeft') seekVoice(m.id, Math.max(0, frac - 0.05), total);
          }}
        >
          {bars.map((v, i) => (
            <i
              key={i}
              className={(i + 0.5) / bars.length <= frac ? 'on' : ''}
              style={{ height: `${3 + (Math.min(31, Math.max(0, Number(v) || 0)) / 31) * 21}px` }}
            />
          ))}
        </div>
        <div className="voice-meta">
          <span>{active && (playing || pos > 0) ? mmss(pos) : mmss(dur)}</span>
          {active && (
            <button type="button" className="voice-rate" onClick={cycleRate} aria-label={`Скорость ${rateLabel(rate)}`}>
              {rateLabel(rate)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const RING = 2 * Math.PI * 48;

function VnoteFace({
  videoRef,
  url,
  playing,
  pos,
  total,
  loading,
  thumb,
  showPlay,
  unheard,
  onToggle,
  onPlay,
  onPause,
  onTimeUpdate,
  onEnded,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  url: string | null;
  playing: boolean;
  pos: number;
  total: number;
  loading: boolean;
  thumb: string | null;
  showPlay: boolean;
  unheard: boolean;
  onToggle: () => void;
  onPlay: () => void;
  onPause: () => void;
  onTimeUpdate: (t: number) => void;
  onEnded: () => void;
}) {
  return (
    <>
      {thumb && !url && <img className="vnote-thumb" src={thumb} alt="" />}
      {url && (
        <video
          ref={videoRef}
          src={url}
          playsInline
          preload="auto"
          onPlay={onPlay}
          onPause={onPause}
          onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
          onEnded={() => onEnded()}
        />
      )}
      <svg className="vnote-ring" viewBox="0 0 100 100" aria-hidden="true">
        <circle
          cx="50"
          cy="50"
          r="48"
          strokeDasharray={RING}
          strokeDashoffset={RING * (1 - Math.min(1, pos / total))}
          style={{ opacity: playing || pos > 0 ? 1 : 0 }}
        />
      </svg>
      {showPlay && !playing && (
        <span className="vnote-play" onClick={(e) => (e.stopPropagation(), void onToggle())}>
          {loading ? <span className="spinner small" /> : <IconPlay size={30} />}
        </span>
      )}
      <span className="vnote-dur">
        {unheard && <i className="unheard inline" title="Не просмотрено" />}
        {playing || pos > 0 ? mmss(pos) : mmss(total)}
      </span>
    </>
  );
}

export function VideoNoteBubble({
  m,
  media,
  mime,
  dur,
  thumb,
}: {
  m: ChatMessage;
  media: string;
  mime: string;
  dur: number;
  thumb?: string;
}) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [stage, setStage] = useState(false);
  const [pos, setPos] = useState(0);
  const want = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const url = useObjectUrl(blob);
  const stop = useCallback(() => video.current?.pause(), []);
  const safeThumb = thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb) ? thumb : null;

  useEffect(() => () => releasePlayback(stop), [stop]);

  useEffect(() => {
    if (url && want.current) {
      want.current = false;
      void video.current?.play().catch(() => {});
    }
  }, [url]);

  useLayoutEffect(() => {
    if (!stage) return;
    return setChatStageInsets();
  }, [stage]);

  useEffect(() => {
    if (stage && url) void video.current?.play().catch(() => {});
  }, [stage, url]);

  const closeStage = useCallback(() => {
    video.current?.pause();
    setStage(false);
  }, []);

  const toggle = async () => {
    const el = video.current;
    if (blob && el) {
      if (el.paused) {
        setStage(true);
        void el.play().catch(() => {});
      } else {
        el.pause();
      }
      return;
    }
    if (loading) return;
    setLoading(true);
    try {
      want.current = true;
      setBlob(await loadDecrypted(media, mime));
      setStage(true);
    } catch {
      want.current = false;
      toast('Не удалось открыть кружок');
    }
    setLoading(false);
  };

  const onPlay = () => {
    claimPlayback(stop);
    setPlaying(true);
    setStage(true);
  };

  const onEnded = () => {
    markListened(m.id);
    releasePlayback(stop);
    setPlaying(false);
    setStage(false);
    setPos(0);
    if (video.current) video.current.currentTime = 0;
  };

  const total = Math.max(0.1, dur);
  const shell = typeof document !== 'undefined' ? document.querySelector('.shell') : null;
  const face = (large: boolean) => (
    <VnoteFace
      videoRef={video}
      url={url}
      playing={playing}
      pos={pos}
      total={total}
      loading={loading}
      thumb={safeThumb}
      showPlay={!large}
      unheard={!m.listenedAt}
      onToggle={toggle}
      onPlay={onPlay}
      onPause={() => setPlaying(false)}
      onTimeUpdate={setPos}
      onEnded={onEnded}
    />
  );

  return (
    <>
      <button
        type="button"
        className={`vnote ${stage ? 'vnote-ghost' : ''}`}
        aria-label={playing ? 'Пауза' : 'Смотреть кружок'}
        onClick={() => void toggle()}
      >
        {stage ? safeThumb && <img className="vnote-thumb" src={safeThumb} alt="" /> : face(false)}
      </button>
      {stage &&
        url &&
        shell &&
        createPortal(
          <div className="vnote-stage" onClick={closeStage} role="presentation">
            <button
              type="button"
              className="vnote vnote-large"
              aria-label={playing ? 'Пауза' : 'Смотреть кружок'}
              onClick={(e) => {
                e.stopPropagation();
                const el = video.current;
                if (!el) return;
                if (el.paused) void el.play().catch(() => {});
                else el.pause();
              }}
            >
              {face(true)}
            </button>
          </div>,
          shell,
        )}
    </>
  );
}