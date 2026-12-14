// Пара создана: приглашение для партнёра и сверка ключа.
import { useEffect, useRef, useState } from 'react';
import { groupDigits } from '../lib/crypto.ts';
import { mmss } from '../lib/format.ts';
import {
  type Invite,
  cachedInvite,
  confirmVerified,
  dissolvePair,
  inviteLinkText,
  newInviteCode,
  refreshMe,
} from '../state/session.ts';
import { errorText, toast, useApp } from '../state/store.ts';
import { Confirm, copyText, shareText, useTicker } from './common.tsx';
import { IconCopy, IconShare, IconShield } from './icons.tsx';

export function InviteScreen() {
  const [invite, setInvite] = useState<Invite | null>(() => cachedInvite());
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useTicker(1000);

  useEffect(() => {
    void inviteLinkText().then(setLink);
    // Партнёр мог войти, пока приложение было закрыто.
    const t = window.setInterval(() => void refreshMe().catch(() => {}), 15_000);
    return () => clearInterval(t);
  }, []);

  const fresh = async () => {
    setBusy(true);
    try {
      setInvite(await newInviteCode());
    } catch (e) {
      toast(errorText(e, 'Не удалось получить код'));
    }
    setBusy(false);
  };

  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || cachedInvite()) return;
    asked.current = true;
    void fresh();
  }, []);

  const left = invite ? Math.max(0, Math.round((invite.expiresAt - Date.now()) / 1000)) : 0;
  const expired = !invite || left === 0;

  return (
    <div className="screen">
      <div className="scroll">
        <div className="onb-body">
          <h1 className="onb-h">Пригласите партнёра</h1>
          <p className="muted">
            Отправьте ссылку в любом мессенджере. Код назовите голосом или отправьте отдельным сообщением: войти можно
            только со ссылкой и кодом вместе.
          </p>

          <div className="onb-card">
            <span className="muted small">Ссылка</span>
            <div className="onb-link" data-testid="invite-link">
              {link}
            </div>
            <div className="onb-row">
              <button
                type="button"
                className="btn primary"
                disabled={!link}
                onClick={async () => {
                  if (!(await shareText(link))) await copyText(link, 'Ссылка скопирована');
                }}
              >
                <IconShare size={20} />
                Отправить
              </button>
              <button type="button" className="btn" disabled={!link} onClick={() => void copyText(link, 'Ссылка скопирована')}>
                <IconCopy size={20} />
                Копировать
              </button>
            </div>
          </div>

          <div className="onb-card">
            <span className="muted small">Код</span>
            {expired ? (
              <p className="muted">Код больше не действует.</p>
            ) : (
              <>
                <div className="digits" data-testid="invite-code">
                  {invite.code}
                </div>
                <p className="muted small center">Действует ещё {mmss(left)}. Подходит один раз.</p>
              </>
            )}
            <div className="onb-row">
              {!expired && (
                <button type="button" className="btn" onClick={() => void copyText(invite.code, 'Код скопирован')}>
                  <IconCopy size={20} />
                  Копировать
                </button>
              )}
              <button type="button" className={`btn ${expired ? 'primary' : ''}`} disabled={busy} onClick={() => void fresh()}>
                Новый код
              </button>
            </div>
          </div>

          <div className="onb-wait">
            <div className="spinner" />
            <span className="muted">Ждём, когда партнёр войдёт…</span>
          </div>

          <button type="button" className="btn ghost block" onClick={() => setConfirm(true)}>
            Отменить и удалить пару
          </button>
        </div>
      </div>
      {confirm && (
        <Confirm
          title="Удалить пару?"
          text="Приглашение перестанет действовать. Ключ восстановления больше не понадобится."
          action="Удалить"
          danger
          onClose={() => setConfirm(false)}
          onConfirm={() => dissolvePair().catch((e) => toast(errorText(e)))}
        />
      )}
    </div>
  );
}

export function VerifyScreen() {
  const pairCode = useApp((s) => s.pairCode);
  const partner = useApp((s) => s.partner);
  const [confirm, setConfirm] = useState(false);

  return (
    <div className="screen">
      <div className="scroll">
        <div className="onb-body">
          <div className="onb-shield">
            <IconShield size={44} />
          </div>
          <h1 className="onb-h center">Сверьте код пары</h1>
          <p className="muted center">
            {partner?.name ?? 'Партнёр'} видит такой же экран. Сравните цифры при встрече или по телефону. Если они
            совпадают, вашу переписку не читает никто третий.
          </p>
          <div className="digits" data-testid="pair-code">
            {groupDigits(pairCode)}
          </div>
          <button type="button" className="btn primary block" onClick={confirmVerified}>
            Совпадает
          </button>
          <button type="button" className="btn ghost block" onClick={() => setConfirm(true)}>
            Не совпадает
          </button>
        </div>
      </div>
      {confirm && (
        <Confirm
          title="Цифры не совпали?"
          text="Значит, приглашение могли перехватить. Пара будет удалена у обоих. Создайте новую и отправьте приглашение другим способом."
          action="Удалить пару"
          danger
          onClose={() => setConfirm(false)}
          onConfirm={() => dissolvePair().catch((e) => toast(errorText(e)))}
        />
      )}
    </div>
  );
}
