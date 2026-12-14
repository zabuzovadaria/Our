// Экраны до входа: создать пару, войти по приглашению, войти на новом телефоне.
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Bytes } from '../lib/b64.ts';
import {
  checkDigits,
  formatRecoveryKey,
  groupDigits,
  keyFromInvite,
  newPairKeyBytes,
  parseRecoveryKey,
} from '../lib/crypto.ts';
import { isIOS, isStandalone } from '../lib/platform.ts';
import {
  type LinkSession,
  createPair,
  isJoinUrl,
  joinPair,
  linkPoll,
  linkStart,
  pendingInviteKey,
  recoverLogin,
  recoverLookup,
} from '../state/session.ts';
import { errorText, useApp } from '../state/store.ts';
import { TopBar, copyText } from './common.tsx';
import { HomeHearts } from './HomeHearts.tsx';
import { IconCopy, IconHeart, IconLock } from './icons.tsx';

type Mode = 'home' | 'create' | 'join' | 'login' | 'recover' | 'link';

const NAME_MAX = 32;

function Page({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="screen">
      <TopBar title={title} onBack={onBack} />
      <div className="scroll">
        <div className="onb-body">{children}</div>
      </div>
    </div>
  );
}

function NameField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="field">
      <span>Ваше имя</span>
      <input
        className="input"
        value={value}
        maxLength={NAME_MAX}
        autoComplete="given-name"
        enterKeyHint="next"
        placeholder="Как вас называть"
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** На iPhone у сайта в Safari и у приложения с экрана «Домой» раздельная память. */
function IosHint() {
  if (!isIOS || isStandalone()) return null;
  return (
    <p className="onb-note">
      На iPhone сначала добавьте «Между нами» на экран «Домой»: «Поделиться» → «На экран „Домой“». Затем откройте его с иконки
      и войдите там. Вход, сделанный в Safari, в приложение с иконки не переносится.
    </p>
  );
}

function Home({ go }: { go: (m: Mode) => void }) {
  const notice = useApp((s) => s.startNotice);
  return (
    <div className="screen onb-hero">
      <HomeHearts />
      <div className="scroll onb-scroll">
        <div className="onb-home">
          <div className="onb-chat" aria-hidden="true">
            <div className="onb-b">Ты уже дома?</div>
            <div className="onb-b mine">Почти. Выбирай фильм, созвонимся 🍿</div>
            <div className="onb-b heart">
              <IconHeart size={30} />
            </div>
          </div>
          <h1 className="onb-title">
            <span>Между</span> нами
          </h1>
          <p className="onb-tagline">Переписка, звонки, кружочки и кино. Только для вас двоих.</p>
          {notice && <p className="onb-notice">{notice}</p>}
          <div className="onb-actions">
            <button type="button" className="btn primary block" onClick={() => go('create')}>
              Создать пару
            </button>
            <button type="button" className="btn block" onClick={() => go('join')}>
              У меня есть приглашение
            </button>
            <button type="button" className="btn ghost block" onClick={() => go('login')}>
              Войти на новом телефоне
            </button>
          </div>
          <IosHint />
          <p className="onb-lock muted small">
            <IconLock size={16} />
            Всё зашифровано. Прочитать переписку можете только вы двое.
          </p>
        </div>
      </div>
    </div>
  );
}

function Create({ back }: { back: () => void }) {
  const [name, setName] = useState('');
  const [raw, setRaw] = useState<Bytes | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!raw) {
    return (
      <Page title="Создать пару" onBack={back}>
        <form
          className="onb-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (name.trim()) setRaw(newPairKeyBytes());
          }}
        >
          <NameField value={name} onChange={setName} />
          <button type="submit" className="btn primary block" disabled={!name.trim()}>
            Дальше
          </button>
        </form>
      </Page>
    );
  }

  const key = formatRecoveryKey(raw);
  return (
    <Page title="Ключ восстановления" onBack={() => setRaw(null)}>
      <p>
        Сохраните этот ключ в надёжном месте. Он понадобится, чтобы открыть переписку на новом телефоне.
      </p>
      <div className="onb-key" data-testid="recovery-key">
        {key}
      </div>
      <button type="button" className="btn block" onClick={() => void copyText(key, 'Ключ скопирован')}>
        <IconCopy size={20} />
        Скопировать
      </button>
      <p className="onb-note">
        Ключ показывается один раз и хранится только у вас. На сервере его нет, поэтому восстановить потерянный ключ
        не сможет никто.
      </p>
      {error && <p className="error-text">{error}</p>}
      <button
        type="button"
        className="btn primary block"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError('');
          try {
            await createPair(name.trim(), raw);
          } catch (e) {
            setError(errorText(e, 'Не удалось создать пару. Попробуйте ещё раз'));
            setBusy(false);
          }
        }}
      >
        Я сохранил ключ
      </button>
    </Page>
  );
}

function Join({ back }: { back: () => void }) {
  const [fromLink] = useState<Bytes | null>(() => pendingInviteKey());
  const [link, setLink] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const raw = fromLink ?? keyFromInvite(link);
  const cleanCode = code.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  const ready = !!raw && cleanCode.length === 6 && !!name.trim();

  return (
    <Page title="Войти по приглашению" onBack={back}>
      <form
        className="onb-form"
        onSubmit={async (e: FormEvent) => {
          e.preventDefault();
          if (!ready || !raw) return;
          setBusy(true);
          setError('');
          try {
            await joinPair(name.trim(), cleanCode, raw);
          } catch (err) {
            setError(errorText(err, 'Не удалось войти. Попробуйте ещё раз'));
            setBusy(false);
          }
        }}
      >
        {fromLink ? (
          <p className="onb-ok">Ссылка-приглашение получена.</p>
        ) : (
          <label className="field">
            <span>Ссылка-приглашение</span>
            <textarea
              className="input"
              rows={3}
              value={link}
              placeholder="Вставьте ссылку от партнёра"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => setLink(e.target.value)}
            />
            {link.trim() && !raw && <em className="error-text">Это не ссылка-приглашение. Скопируйте её целиком</em>}
          </label>
        )}
        <label className="field">
          <span>Код из 6 знаков</span>
          <input
            className="input code"
            value={code}
            maxLength={7}
            autoCapitalize="characters"
            autoCorrect="off"
            autoComplete="one-time-code"
            spellCheck={false}
            placeholder="······"
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        <NameField value={name} onChange={setName} />
        {error && <p className="error-text">{error}</p>}
        <button type="submit" className="btn primary block" disabled={!ready || busy}>
          Войти в пару
        </button>
        <IosHint />
      </form>
    </Page>
  );
}

function Login({ go, back }: { go: (m: Mode) => void; back: () => void }) {
  return (
    <Page title="Новый телефон" onBack={back}>
      <p className="muted">Выберите, как войти в свою пару на этом телефоне.</p>
      <button type="button" className="onb-choice" onClick={() => go('link')}>
        <b>Через телефон, где вход уже выполнен</b>
        <span className="muted small">Подтвердите вход на своём или на телефоне партнёра</span>
      </button>
      <button type="button" className="onb-choice" onClick={() => go('recover')}>
        <b>По ключу восстановления</b>
        <span className="muted small">52 знака, которые вы сохранили при создании пары</span>
      </button>
      <IosHint />
    </Page>
  );
}

function Recover({ back }: { back: () => void }) {
  const [text, setText] = useState('');
  const [users, setUsers] = useState<{ id: string; name: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const raw = parseRecoveryKey(text);

  const run = async (fn: () => Promise<void>, fallback: string) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(errorText(e, fallback));
    }
    setBusy(false);
  };

  if (users && raw) {
    return (
      <Page title="Кто вы?" onBack={() => setUsers(null)}>
        <p className="muted">Ключ у пары общий. Выберите себя.</p>
        {users.map((u) => (
          <button
            key={u.id}
            type="button"
            className="onb-choice"
            disabled={busy}
            onClick={() => void run(() => recoverLogin(raw, u.id), 'Не удалось войти')}
          >
            <b>{u.name}</b>
          </button>
        ))}
        {error && <p className="error-text">{error}</p>}
      </Page>
    );
  }

  return (
    <Page title="Ключ восстановления" onBack={back}>
      <form
        className="onb-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (raw) void run(async () => setUsers(await recoverLookup(raw)), 'Ключ не подошёл');
        }}
      >
        <label className="field">
          <span>Ключ восстановления</span>
          <textarea
            className="input onb-key-input"
            rows={4}
            value={text}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="XXXX XXXX XXXX …"
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        {error && <p className="error-text">{error}</p>}
        <button type="submit" className="btn primary block" disabled={!raw || busy}>
          Продолжить
        </button>
      </form>
    </Page>
  );
}

function LinkDevice({ back }: { back: () => void }) {
  const [code, setCode] = useState('');
  const [session, setSession] = useState<LinkSession | null>(null);
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const clean = code.replace(/\D/g, '');

  useEffect(() => {
    // В разработке React запускает эффект дважды: после очистки метку нужно поднять снова.
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Ждём, пока на втором телефоне нажмут «Это я».
  useEffect(() => {
    if (!session) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      if (Date.now() > session.expiresAt) {
        setSession(null);
        setError('Время вышло. Начните вход заново');
        return;
      }
      try {
        const st = await linkPoll(session);
        if (stop || st === 'done') return;
        if (st === 'rejected') {
          setSession(null);
          setError('Вход отклонён на втором телефоне');
          return;
        }
      } catch (e) {
        if (stop) return;
        setSession(null);
        setError(errorText(e, 'Не удалось войти. Начните заново'));
        return;
      }
      timer = window.setTimeout(tick, 2000);
    };
    let timer = window.setTimeout(tick, 1500);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [session]);

  if (session) {
    return (
      <Page title="Подтвердите вход" onBack={() => setSession(null)}>
        <p>
          Откройте «Между нами» на телефоне, где вход уже выполнен. Там появится запрос с такими же цифрами. Если цифры
          совпадают, нажмите «Это я».
        </p>
        <div className="digits" data-testid="check-digits">
          {groupDigits(digits, 3)}
        </div>
        <div className="onb-wait">
          <div className="spinner" />
          <span className="muted">Ждём подтверждения…</span>
        </div>
      </Page>
    );
  }

  return (
    <Page title="Вход через второй телефон" onBack={back}>
      <form
        className="onb-form"
        onSubmit={async (e: FormEvent) => {
          e.preventDefault();
          if (clean.length !== 12) return;
          setBusy(true);
          setError('');
          try {
            const s = await linkStart(clean);
            const d = await checkDigits(s.publicKey);
            if (!alive.current) return;
            setDigits(d);
            setSession(s);
          } catch (err) {
            setError(errorText(err, 'Не удалось начать вход'));
          }
          setBusy(false);
        }}
      >
        <p className="muted">
          Код пары показан на телефоне, где вход уже выполнен: «Настройки» → «Защита». Это 12 цифр.
        </p>
        <label className="field">
          <span>Код пары</span>
          <input
            className="input code"
            value={code}
            inputMode="numeric"
            maxLength={16}
            autoComplete="off"
            placeholder="0000 0000 0000"
            onChange={(e) => setCode(e.target.value)}
          />
        </label>
        {error && <p className="error-text">{error}</p>}
        <button type="submit" className="btn primary block" disabled={clean.length !== 12 || busy}>
          Продолжить
        </button>
      </form>
    </Page>
  );
}

export function Onboarding() {
  const [mode, setMode] = useState<Mode>(() => (pendingInviteKey() || isJoinUrl() ? 'join' : 'home'));
  const home = () => setMode('home');
  switch (mode) {
    case 'create':
      return <Create back={home} />;
    case 'join':
      return <Join back={home} />;
    case 'login':
      return <Login go={setMode} back={home} />;
    case 'recover':
      return <Recover back={() => setMode('login')} />;
    case 'link':
      return <LinkDevice back={() => setMode('login')} />;
    default:
      return <Home go={setMode} />;
  }
}
