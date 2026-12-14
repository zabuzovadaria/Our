// То, что живёт поверх любого экрана: летящие сердца, подсказка, запрос входа с нового телефона.
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import type { LinkRequestInfo } from '../../../shared/types.ts';
import { checkDigits, groupDigits } from '../lib/crypto.ts';
import { reducedMotion } from '../lib/platform.ts';
import { setHeartLayer } from '../state/hearts.ts';
import { approveLink, rejectLink } from '../state/session.ts';
import { errorText, toast, useApp } from '../state/store.ts';
import { Dialog } from './common.tsx';
import { HEART_PATH } from './icons.tsx';

interface Flying {
  id: number;
  left: number;
  size: number;
  dur: number;
  delay: number;
  sway: number;
  tilt: number;
}

const MAX_HEARTS = 60;

export function HeartsOverlay() {
  const [hearts, setHearts] = useState<Flying[]>([]);
  const [still, setStill] = useState(0);
  const next = useRef(0);

  useEffect(() => {
    setHeartLayer((count) => {
      // Меньше движения: сердца не летают, остаётся короткое появление.
      if (reducedMotion()) {
        setStill((n) => n + 1);
        return;
      }
      const fresh: Flying[] = Array.from({ length: count }, () => ({
        id: ++next.current,
        left: 6 + Math.random() * 82,
        size: 22 + Math.random() * 30,
        dur: 1.9 + Math.random() * 1.3,
        delay: Math.random() * 0.35,
        sway: -50 + Math.random() * 100,
        tilt: -25 + Math.random() * 50,
      }));
      setHearts((list) => [...list, ...fresh].slice(-MAX_HEARTS));
    });
    return () => setHeartLayer(() => {});
  }, []);

  if (!hearts.length && !still) return null;
  return (
    <div className="hearts-layer" aria-hidden="true">
      {hearts.map((h) => (
        <span
          key={h.id}
          className="heart-fly"
          style={
            {
              left: `${h.left}%`,
              width: h.size,
              height: h.size,
              animationDelay: `${h.delay}s`,
              '--dur': `${h.dur}s`,
              '--sway': `${h.sway}px`,
              '--tilt': `${h.tilt}deg`,
            } as CSSProperties
          }
          onAnimationEnd={() => setHearts((list) => list.filter((x) => x.id !== h.id))}
        >
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d={HEART_PATH} />
          </svg>
        </span>
      ))}
      {still > 0 && (
        <span key={still} className="heart-still" onAnimationEnd={() => setStill(0)}>
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d={HEART_PATH} />
          </svg>
        </span>
      )}
    </div>
  );
}

export function Toast() {
  const t = useApp((s) => s.toast);
  if (!t) return null;
  return (
    <div key={t.id} className="toast" role="status">
      {t.text}
    </div>
  );
}

/** Новый телефон просит ключ пары. Подтвердить может любой из двоих, сверив цифры. */
export function LinkRequestModal() {
  const req = useApp((s) => s.links[0]) as LinkRequestInfo | undefined;
  const me = useApp((s) => s.me);
  const partner = useApp((s) => s.partner);
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDigits('');
    if (req) void checkDigits(req.publicKey).then(setDigits);
  }, [req?.id]);

  if (!req || !me) return null;

  const act = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
    } catch (e) {
      toast(errorText(e, 'Не получилось. Попробуйте ещё раз'));
    }
    setBusy(false);
  };

  return (
    <Dialog>
      <h2>Вход с нового телефона</h2>
      <p className="muted">
        Кто-то ввёл код вашей пары и хочет войти. Подтверждайте, только если это вы или ваш партнёр и цифры на новом
        телефоне такие же.
      </p>
      <div className="digits" data-testid="link-digits">
        {digits ? groupDigits(digits, 3) : '··· ···'}
      </div>
      <div className="dialog-actions">
        <button
          type="button"
          className="btn primary"
          disabled={busy || !digits}
          onClick={() => void act(() => approveLink(req, me.id), 'Вход подтверждён')}
        >
          Это я
        </button>
        {partner && (
          <button
            type="button"
            className="btn"
            disabled={busy || !digits}
            onClick={() => void act(() => approveLink(req, partner.id), 'Вход подтверждён')}
          >
            Это {partner.name}
          </button>
        )}
        <button
          type="button"
          className="btn danger"
          disabled={busy}
          onClick={() => void act(() => rejectLink(req.id), 'Вход отклонён')}
        >
          Отклонить
        </button>
      </div>
    </Dialog>
  );
}
