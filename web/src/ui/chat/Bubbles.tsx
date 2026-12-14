// Голосовое и кружок в ленте.
import { useCallback, useEffect, useRef, useState } from 'react';
import { mmss } from '../../lib/format.ts';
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

/** Кружок: по нажатию растёт в ленте почти на всю ширину чата, как в Telegram. */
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
  const [big, setBig] = useState(false);
  const [pos, setPos] = useState(0);
  const want = useRef(false);
  const root = useRef<HTMLButtonElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const url = useObjectUrl(blob);
  // Заиграло другое голосовое или кружок: этот останавливается и сжимается обратно.
  const stop = useCallback(() => {
    video.current?.pause();
    setBig(false);
  }, []);
  const safeThumb = thumb && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(thumb) ? thumb : null;

  useEffect(() => () => releasePlayback(stop), [stop]);

  useEffect(() => {
    if (url && want.current) {
      want.current = false;
      void video.current?.play().catch(() => {});
    }
  }, [url]);

  // Вырос — показываем целиком, когда закончится анимация размера.
  useEffect(() => {
    if (!big) return;
    const t = window.setTimeout(() => root.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 320);
    return () => clearTimeout(t);
  }, [big]);

  const toggle = async () => {
    const el = video.current;
    if (blob && el) {
      if (el.paused) {
        setBig(true);
        void el.play().catch(() => {});
      } else el.pause();
      return;
    }
    if (loading) return;
    setBig(true);
    setLoading(true);
    try {
      want.current = true;
      setBlob(await loadDecrypted(media, mime));
    } catch {
      want.current = false;
      setBig(false);
      toast('Не удалось открыть кружок');
    }
    setLoading(false);
  };

  const total = Math.max(0.1, dur);
  return (
    <button
      ref={root}
      type="button"
      className={`vnote ${big ? 'big' : ''}`}
      aria-label={playing ? 'Пауза' : 'Смотреть кружок'}
      onClick={() => void toggle()}
    >
      {safeThumb && !url && <img className="vnote-thumb" src={safeThumb} alt="" />}
      {url && (
        <video
          ref={video}
          src={url}
          playsInline
          preload="auto"
          onPlay={() => {
            claimPlayback(stop);
            setPlaying(true);
          }}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
          onEnded={(e) => {
            markListened(m.id);
            releasePlayback(stop);
            e.currentTarget.currentTime = 0;
            setPos(0);
            setBig(false);
          }}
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
      {!playing && (
        <span className="vnote-play">{loading ? <span className="spinner small" /> : <IconPlay size={30} />}</span>
      )}
      <span className="vnote-dur">
        {!m.listenedAt && <i className="unheard inline" title="Не просмотрено" />}
        {playing || pos > 0 ? mmss(pos) : mmss(dur)}
      </span>
    </button>
  );
}
