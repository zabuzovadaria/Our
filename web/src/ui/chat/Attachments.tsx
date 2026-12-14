// Вложения: фото, видео и файлы в ленте, меню «скрепки» и окно перед отправкой.
import {
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  AttachError,
  MAX_ATTACH,
  type Picked,
  extOf,
  fileSize,
  pick,
  prepare,
  safeThumb,
  saveBlob,
} from '../../lib/attach.ts';
import { mmss } from '../../lib/format.ts';
import { type ChatMessage, MAX_TEXT, sendAttachments } from '../../state/chat.ts';
import { loadDecrypted, useTransfers } from '../../state/media.ts';
import { app, toast } from '../../state/store.ts';
import { type ViewItem, openViewer } from '../../state/viewer.ts';
import { Sheet, useObjectUrl } from '../common.tsx';
import { IconClip, IconClose, IconDownload, IconFile, IconImage, IconPhoto, IconPlay, IconSend } from '../icons.tsx';

type VisualContent = Extract<ChatMessage['content'], { kind: 'photo' | 'video' }>;
type FileContent = Extract<ChatMessage['content'], { kind: 'file' }>;

/** Элемент появился рядом с экраном: только тогда тратим сеть и время на расшифровку. */
function useInView<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === 'undefined') return setSeen(true);
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setSeen(true), {
      rootMargin: '300px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

function Ring({ frac }: { frac: number }) {
  const r = 20;
  const len = 2 * Math.PI * r;
  return (
    <svg className="att-ring" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r={r} strokeDasharray={len} strokeDashoffset={len * (1 - Math.max(0.04, frac))} />
    </svg>
  );
}

const asViewItem = (m: ChatMessage, from: string): ViewItem | null => {
  const c = m.content;
  if (c.kind !== 'photo' && c.kind !== 'video') return null;
  return {
    id: m.id,
    kind: c.kind,
    media: c.media,
    mime: c.mime,
    w: c.w,
    h: c.h,
    thumb: safeThumb(c.thumb),
    name: c.name ?? '',
    from,
    at: m.createdAt,
  };
};

function MediaTile({
  c,
  onOpen,
  style,
}: {
  c: VisualContent;
  onOpen: () => void;
  style?: CSSProperties;
}) {
  const [ref, seen] = useInView<HTMLButtonElement>();
  const [blob, setBlob] = useState<Blob | null>(null);
  const [failed, setFailed] = useState(false);
  const url = useObjectUrl(blob);
  const thumb = safeThumb(c.thumb);
  const progress = useTransfers((s) => s[c.media]);
  const photo = c.kind === 'photo';

  useEffect(() => {
    if (!seen || !photo) return;
    let alive = true;
    loadDecrypted(c.media, c.mime).then(
      (b) => alive && setBlob(b),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, [seen, photo, c.media, c.mime]);

  return (
    <button
      ref={ref}
      type="button"
      className={`att-tile ${url ? 'ready' : ''}`}
      style={style}
      aria-label={photo ? 'Открыть фото' : 'Смотреть видео'}
      onClick={onOpen}
    >
      {thumb && <img className="att-thumb" src={thumb} alt="" draggable={false} />}
      {url && <img className="att-img" src={url} alt="" draggable={false} />}
      {!photo && (
        <>
          <span className="att-play">
            <IconPlay size={26} />
          </span>
          {typeof c.dur === 'number' && <span className="att-dur">{mmss(c.dur)}</span>}
        </>
      )}
      {progress !== undefined && (
        <span className="att-progress">
          <Ring frac={progress} />
        </span>
      )}
      {failed && !url && <span className="att-dur">Не открылось</span>}
    </button>
  );
}

function tileSize(w: number, h: number): CSSProperties {
  const ratio = Math.min(1.8, Math.max(0.55, w / Math.max(1, h)));
  return { aspectRatio: String(ratio), width: ratio >= 1 ? 'min(280px, 72vw)' : `min(${Math.round(280 * ratio)}px, 60vw)` };
}

/** Одно фото или видео либо альбом из нескольких. Подпись — под картинками, как в Telegram. */
export function VisualBubble({ items }: { items: ChatMessage[] }) {
  const partner = app().partner?.name ?? '';
  const myName = app().me?.name ?? '';
  const open = (i: number) => {
    const list = items.map((m) => asViewItem(m, m.senderId === app().me?.id ? myName : partner)).filter(Boolean);
    openViewer(list as ViewItem[], i);
  };
  const caption = items.map((m) => (m.content as VisualContent).cap).find(Boolean);
  const n = items.length;
  const first = items[0]!.content as VisualContent;

  return (
    <div className={`bubble att ${caption ? 'with-cap' : ''}`}>
      {n === 1 ? (
        <MediaTile c={first} onOpen={() => open(0)} style={tileSize(first.w, first.h)} />
      ) : (
        <div className={`att-album n${Math.min(n, 5)}`}>
          {items.map((m, i) => (
            <MediaTile key={m.id} c={m.content as VisualContent} onOpen={() => open(i)} />
          ))}
        </div>
      )}
      {caption && <div className="att-cap">{caption}</div>}
    </div>
  );
}

export function FileBubble({ c }: { c: FileContent }) {
  const progress = useTransfers((s) => s[c.media]);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await saveBlob(await loadDecrypted(c.media, c.mime), c.name);
    } catch {
      toast('Не удалось скачать файл');
    }
    setBusy(false);
  };
  return (
    <div className="bubble file-bubble">
      <button type="button" className="file-row" onClick={() => void save()} aria-label={`Скачать ${c.name}`}>
        <span className="file-icon">
          {progress !== undefined ? (
            <Ring frac={progress} />
          ) : busy ? (
            <span className="spinner small" />
          ) : (
            <IconDownload size={22} />
          )}
        </span>
        <span className="file-text">
          <b>{c.name}</b>
          <em>
            {fileSize(c.size)} · {extOf(c.name)}
          </em>
        </span>
      </button>
      {c.cap && <div className="att-cap">{c.cap}</div>}
    </div>
  );
}

// ——— Выбор и отправка ———

function PickedThumb({ p, onRemove }: { p: Picked; onRemove: () => void }) {
  const url = useObjectUrl(p.kind === 'file' ? null : p.file);
  return (
    <div className={`pick ${p.kind}`}>
      {p.kind === 'photo' && url && <img src={url} alt="" />}
      {p.kind === 'video' && url && <video src={url} muted playsInline preload="metadata" />}
      {p.kind === 'file' && (
        <div className="pick-file">
          <span className="file-icon">
            <IconFile size={22} />
          </span>
          <span className="file-text">
            <b>{p.file.name}</b>
            <em>{fileSize(p.file.size)}</em>
          </span>
        </div>
      )}
      {p.kind === 'video' && (
        <span className="pick-badge">
          <IconPlay size={14} />
        </span>
      )}
      <button type="button" className="pick-x" aria-label="Убрать" onClick={onRemove}>
        <IconClose size={16} />
      </button>
    </div>
  );
}

function PreviewSheet({ items, onClose }: { items: Picked[]; onClose: () => void }) {
  const [list, setList] = useState(items);
  const [cap, setCap] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!list.length) onClose();
  }, [list, onClose]);

  const send = async () => {
    setBusy(true);
    try {
      const ready = [];
      for (const p of list) ready.push(await prepare(p));
      onClose();
      await sendAttachments(ready, cap);
    } catch (e) {
      toast(e instanceof AttachError ? e.message : 'Не удалось подготовить файл', 4000);
      setBusy(false);
    }
  };

  const files = list.every((p) => p.kind === 'file');
  const title =
    list.length === 1
      ? files
        ? 'Отправить файл'
        : list[0]!.kind === 'video'
          ? 'Отправить видео'
          : 'Отправить фото'
      : `Выбрано: ${list.length}`;

  return (
    <Sheet onClose={busy ? () => {} : onClose}>
      <div className="att-sheet-head">
        <h2>{title}</h2>
        <button type="button" className="icon-btn" aria-label="Закрыть" onClick={onClose} disabled={busy}>
          <IconClose />
        </button>
      </div>
      <div className={`picks ${files ? 'files' : ''} n${Math.min(list.length, 3)}`}>
        {list.map((p) => (
          <PickedThumb key={p.key} p={p} onRemove={() => setList((l) => l.filter((x) => x.key !== p.key))} />
        ))}
      </div>
      <div className="att-send-row">
        <textarea
          className="composer-input"
          rows={1}
          placeholder="Подпись"
          value={cap}
          maxLength={MAX_TEXT}
          onChange={(e) => setCap(e.target.value)}
        />
        <button type="button" className="send-btn" aria-label="Отправить" disabled={busy} onClick={() => void send()}>
          {busy ? <span className="spinner small" /> : <IconSend />}
        </button>
      </div>
    </Sheet>
  );
}

function MenuItem({ icon, title, hint, tone, onClick }: { icon: ReactNode; title: string; hint: string; tone: string; onClick: () => void }) {
  return (
    <button type="button" className="att-item" onClick={onClick}>
      <span className={`att-item-icon ${tone}`}>{icon}</span>
      <span className="att-item-text">
        <b>{title}</b>
        <em>{hint}</em>
      </span>
    </button>
  );
}

const coarse = window.matchMedia('(pointer: coarse)').matches;

/** Скрепка в поле ввода: галерея, камера, файл. */
export function AttachButton({ disabled }: { disabled?: boolean }) {
  const [menu, setMenu] = useState(false);
  const [picked, setPicked] = useState<Picked[] | null>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);

  const onFiles = (list: FileList | null, asFiles: boolean) => {
    setMenu(false);
    if (!list?.length) return;
    if (list.length > MAX_ATTACH) toast(`За раз можно отправить до ${MAX_ATTACH} файлов`);
    setPicked(pick([...list].slice(0, MAX_ATTACH), asFiles));
  };

  const input = (ref: RefObject<HTMLInputElement | null>, props: InputHTMLAttributes<HTMLInputElement>, asFiles: boolean) => (
    <input
      ref={ref}
      type="file"
      hidden
      {...props}
      onChange={(e) => {
        onFiles(e.target.files, asFiles);
        e.target.value = '';
      }}
    />
  );

  return (
    <>
      <button
        type="button"
        className="icon-btn attach-btn"
        aria-label="Прикрепить"
        disabled={disabled}
        onClick={() => setMenu(true)}
      >
        <IconClip />
      </button>
      {input(gallery, { accept: 'image/*,video/*', multiple: true }, false)}
      {input(camera, { accept: 'image/*', capture: 'environment' }, false)}
      {input(files, { multiple: true }, true)}
      {menu && (
        <Sheet onClose={() => setMenu(false)}>
          <div className="att-menu">
            <MenuItem
              icon={<IconImage />}
              title="Фото или видео"
              hint="Из галереи, можно сразу несколько"
              tone="violet"
              onClick={() => gallery.current?.click()}
            />
            {coarse && (
              <MenuItem
                icon={<IconPhoto />}
                title="Камера"
                hint="Сделать снимок"
                tone="coral"
                onClick={() => camera.current?.click()}
              />
            )}
            <MenuItem
              icon={<IconFile />}
              title="Файл"
              hint="Документ, музыка, фото без сжатия · до 20 МБ"
              tone="blue"
              onClick={() => files.current?.click()}
            />
          </div>
        </Sheet>
      )}
      {picked && <PreviewSheet items={picked} onClose={() => setPicked(null)} />}
    </>
  );
}
