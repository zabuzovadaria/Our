// Фото и видео на весь экран: свайп вниз закрывает, вбок — листает альбом.
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { saveBlob } from '../lib/attach.ts';
import { clock, dayLabel } from '../lib/format.ts';
import { loadDecrypted, useTransfers } from '../state/media.ts';
import { claimPlayback, releasePlayback } from '../state/player.ts';
import { toast } from '../state/store.ts';
import { type ViewItem, closeViewer, stepViewer, useViewer } from '../state/viewer.ts';
import { useObjectUrl } from './common.tsx';
import { IconBack, IconChevron, IconDownload } from './icons.tsx';

function Slide({ item }: { item: ViewItem }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const url = useObjectUrl(blob);
  const progress = useTransfers((s) => s[item.media]);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let alive = true;
    setBlob(null);
    setFailed(false);
    loadDecrypted(item.media, item.mime).then(
      (b) => alive && setBlob(b),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [item.media, item.mime]);

  const [stop] = useState(() => () => video.current?.pause());
  useEffect(() => () => releasePlayback(stop), [stop]);

  return (
    <div className="viewer-slide">
      {!url && item.thumb && (
        <img className="viewer-thumb" src={item.thumb} alt="" style={{ aspectRatio: `${item.w} / ${item.h}` }} />
      )}
      {url && item.kind === 'photo' && <img className="viewer-media" src={url} alt="" draggable={false} />}
      {url && item.kind === 'video' && (
        <video
          ref={video}
          className="viewer-media"
          src={url}
          controls
          autoPlay
          playsInline
          onPlay={() => claimPlayback(stop)}
        />
      )}
      {!url && !failed && (
        <div className="viewer-wait">
          <span className="spinner" />
          {progress !== undefined && <span>{Math.round(progress * 100)}%</span>}
        </div>
      )}
      {failed && <div className="viewer-wait">Не удалось открыть</div>}
    </div>
  );
}

export function Viewer() {
  const items = useViewer((s) => s.items);
  const index = useViewer((s) => s.index);
  const [drag, setDrag] = useState({ x: 0, y: 0, on: false });
  const start = useRef({ x: 0, y: 0, axis: '' as '' | 'x' | 'y' });
  const item = items[index];

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeViewer();
      if (e.key === 'ArrowRight') stepViewer(1);
      if (e.key === 'ArrowLeft') stepViewer(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item]);

  if (!item) return null;

  const save = async () => {
    try {
      const blob = await loadDecrypted(item.media, item.mime);
      const ext = item.kind === 'photo' ? (item.mime === 'image/gif' ? 'gif' : 'jpg') : 'mp4';
      await saveBlob(blob, item.name || `mezhdu-nami-${item.at}.${ext}`);
    } catch {
      toast('Не удалось сохранить');
    }
  };

  const fade = drag.on && start.current.axis === 'y' ? Math.max(0.25, 1 - Math.abs(drag.y) / 400) : 1;

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Просмотр" style={{ '--fade': fade } as CSSProperties}>
      <header className="viewer-bar">
        <button type="button" className="icon-btn" aria-label="Закрыть" onClick={closeViewer}>
          <IconBack />
        </button>
        <div className="viewer-who">
          <b>{item.from}</b>
          <span>
            {dayLabel(item.at)}, {clock(item.at)}
            {items.length > 1 && ` · ${index + 1} из ${items.length}`}
          </span>
        </div>
        <button type="button" className="icon-btn" aria-label="Сохранить" onClick={() => void save()}>
          <IconDownload />
        </button>
      </header>
      <div
        className="viewer-stage"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).tagName === 'VIDEO') return;
          start.current = { x: e.clientX, y: e.clientY, axis: '' };
          setDrag({ x: 0, y: 0, on: true });
        }}
        onPointerMove={(e) => {
          if (!drag.on) return;
          const dx = e.clientX - start.current.x;
          const dy = e.clientY - start.current.y;
          if (!start.current.axis && Math.hypot(dx, dy) > 8) start.current.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
          if (start.current.axis === 'x') setDrag({ x: dx, y: 0, on: true });
          if (start.current.axis === 'y') setDrag({ x: 0, y: dy, on: true });
        }}
        onPointerUp={() => {
          const { axis } = start.current;
          if (axis === 'y' && Math.abs(drag.y) > 110) closeViewer();
          if (axis === 'x' && drag.x < -60) stepViewer(1);
          if (axis === 'x' && drag.x > 60) stepViewer(-1);
          setDrag({ x: 0, y: 0, on: false });
        }}
        onPointerCancel={() => setDrag({ x: 0, y: 0, on: false })}
      >
        <div
          key={item.id}
          className={`viewer-track ${drag.on ? 'dragging' : ''}`}
          style={{ transform: `translate(${drag.x}px, ${drag.y}px) scale(${start.current.axis === 'y' && drag.on ? fade * 0.15 + 0.85 : 1})` }}
        >
          <Slide item={item} />
        </div>
        {index > 0 && (
          <button type="button" className="viewer-nav prev" aria-label="Предыдущее" onClick={() => stepViewer(-1)}>
            <IconBack />
          </button>
        )}
        {index < items.length - 1 && (
          <button type="button" className="viewer-nav next" aria-label="Следующее" onClick={() => stepViewer(1)}>
            <IconChevron />
          </button>
        )}
      </div>
    </div>
  );
}
