import { type ReactNode, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PublicUser } from '../../../shared/types.ts';
import { nativeApp } from '../lib/native.ts';
import { loadDecrypted } from '../state/media.ts';
import { toast } from '../state/store.ts';
import { IconBack } from './icons.tsx';

/** Временный адрес для расшифрованного файла. Живёт, пока элемент на экране. */
export function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  return url;
}

const avatarCache = new Map<string, Promise<Blob>>();

export function Avatar({ user, size = 40 }: { user: Pick<PublicUser, 'name' | 'avatar'> | null; size?: number }) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const id = user?.avatar ?? null;
  useEffect(() => {
    setBlob(null);
    if (!id) return;
    let alive = true;
    let p = avatarCache.get(id);
    if (!p) {
      p = loadDecrypted(id, 'image/jpeg');
      avatarCache.set(id, p);
      p.catch(() => avatarCache.delete(id));
    }
    p.then(
      (b) => alive && setBlob(b),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [id]);
  const url = useObjectUrl(blob);
  const letter = (user?.name ?? '').trim().charAt(0).toUpperCase() || '♥';
  return (
    <div className="avatar" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {url ? <img src={url} alt="" /> : letter}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="toggle"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

export function TopBar({ title, onBack, children }: { title: string; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="topbar">
      {onBack && (
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Назад">
          <IconBack />
        </button>
      )}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

/** Окна открываются поверх всего приложения, даже если их вызвали из поля ввода или шторки. */
const layer = (node: ReactNode) => createPortal(node, document.querySelector('.shell') ?? document.body);

export function Dialog({ children, onClose }: { children: ReactNode; onClose?: () => void }) {
  return layer(
    <div
      className="backdrop middle"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="dialog" role="dialog" aria-modal="true">
        {children}
      </div>
    </div>,
  );
}

export function Sheet({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return layer(
    <div
      className="backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true">
        {children}
      </div>
    </div>,
  );
}

export function Confirm({
  title,
  text,
  action,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  text?: string;
  action: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog onClose={busy ? undefined : onClose}>
      <h2>{title}</h2>
      {text && <p className="muted">{text}</p>}
      <div className="dialog-actions">
        <button
          type="button"
          className={`btn ${danger ? 'danger' : 'primary'}`}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
              onClose();
            }
          }}
        >
          {action}
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
          Отмена
        </button>
      </div>
    </Dialog>
  );
}

export async function copyText(text: string, done = 'Скопировано'): Promise<void> {
  try {
    const native = nativeApp();
    if (native?.copyText) native.copyText(text);
    else await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast('Не удалось скопировать. Выделите текст и скопируйте вручную');
  }
}

/** Системное «Поделиться». false: телефон так не умеет или человек закрыл окно. */
export async function shareText(text: string): Promise<boolean> {
  const native = nativeApp();
  if (native?.shareText) {
    native.shareText(text);
    return true;
  }
  if (!navigator.share) return false;
  try {
    await navigator.share({ text });
    return true;
  } catch {
    return false;
  }
}

/** Перерисовывает раз в заданное время: для таймеров и «в сети 5 мин назад». */
export function useTicker(ms: number, on = true): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => setN((v) => v + 1), ms);
    return () => clearInterval(t);
  }, [ms, on]);
  return n;
}
