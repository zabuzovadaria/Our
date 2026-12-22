// Настройки: список и подстраницы.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { DeviceInfo, Settings, Theme } from '../../../../shared/types.ts';
import { groupDigits } from '../../lib/crypto.ts';
import { dayLabel, lastSeenLabel } from '../../lib/format.ts';
import { promptInstall, useInstallState } from '../../lib/install.ts';
import {
  WALLPAPERS,
  type WallpaperId,
  applyWallpaper,
  removeCustomWallpaper,
  setCustomWallpaper,
  useWallpaper,
} from '../../lib/wallpapers.ts';
import { isNativeApp } from '../../lib/native.ts';
import { socket } from '../../lib/socket.ts';
import { heartSound, vibrate } from '../../lib/feedback.ts';
import { canVibrate, isIOS } from '../../lib/platform.ts';
import { type PushState, disablePush, enablePush, pushState } from '../../lib/push.ts';
import { devicePrefs, mediaErrorText } from '../../state/call.ts';
import { encryptToCache, uploadFromCache } from '../../state/media.ts';
import {
  clearHistory,
  dissolvePair,
  listDevices,
  logout,
  logoutOthers,
  updateProfile,
  updateSettings,
} from '../../state/session.ts';
import { type SettingsPage, errorText, setApp, toast, useApp } from '../../state/store.ts';
import { Slider } from '../cinema/CinemaScreen.tsx';
import { Avatar, Confirm, Dialog, Toggle, TopBar, copyText, useTicker } from '../common.tsx';
import {
  IconBell,
  IconChevron,
  IconDownload,
  IconFilm,
  IconLogout,
  IconPalette,
  IconPhone,
  IconPlus,
  IconShare,
  IconShield,
  IconUser,
  IconUsers,
  IconVolume,
} from '../icons.tsx';

const PAGES: { id: SettingsPage; title: string; icon: ReactNode }[] = [
  { id: 'profile', title: 'Профиль', icon: <IconUser /> },
  { id: 'pair', title: 'Пара', icon: <IconUsers /> },
  { id: 'security', title: 'Защита', icon: <IconShield /> },
  { id: 'notifications', title: 'Уведомления', icon: <IconBell /> },
  { id: 'sound', title: 'Звук и вибрация', icon: <IconVolume /> },
  { id: 'calls', title: 'Звонки', icon: <IconPhone /> },
  { id: 'appearance', title: 'Оформление', icon: <IconPalette /> },
  { id: 'cinema', title: 'Кино', icon: <IconFilm /> },
  { id: 'app', title: 'Приложение', icon: <IconDownload /> },
  { id: 'data', title: 'Выход и данные', icon: <IconLogout /> },
];

const save = (patch: Partial<Settings>): void => {
  updateSettings(patch).catch((e) => toast(errorText(e, 'Не удалось сохранить. Проверьте сеть')));
};

function Row({ label, hint, children }: { label: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <span>{label}</span>
        {hint && <em>{hint}</em>}
      </div>
      {children}
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="set-note">{children}</p>;
}

// ——— Профиль ———

async function toAvatarJpeg(file: File): Promise<Uint8Array<ArrayBuffer>> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  canvas
    .getContext('2d')!
    .drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Картинка не открылась');
  return new Uint8Array(await blob.arrayBuffer());
}

function Profile() {
  const me = useApp((s) => s.me);
  const [name, setName] = useState(me?.name ?? '');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const changed = name.trim() !== (me?.name ?? '') && name.trim().length > 0;

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok);
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
    setBusy(false);
  };

  return (
    <>
      <div className="set-avatar">
        <Avatar user={me} size={104} />
        <div className="set-avatar-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => file.current?.click()}>
            Выбрать картинку
          </button>
          {me?.avatar && (
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={() => void run(() => updateProfile({ avatar: null }), 'Картинка убрана')}
            >
              Убрать
            </button>
          )}
        </div>
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            void run(async () => {
              // Картинка шифруется на телефоне, как и записи.
              const id = await encryptToCache(await toAvatarJpeg(f));
              await uploadFromCache(id);
              await updateProfile({ avatar: id });
            }, 'Картинка обновлена');
          }}
        />
      </div>
      <form
        className="set-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) void run(() => updateProfile({ name: name.trim() }), 'Имя сохранено');
        }}
      >
        <label className="field">
          <span>Имя</span>
          <input className="input" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="btn primary block" disabled={!changed || busy}>
          Сохранить
        </button>
      </form>
      <Note>Имя видит партнёр. Оно же стоит в заголовке уведомлений.</Note>
    </>
  );
}

// ——— Пара ———

function Pair() {
  const partner = useApp((s) => s.partner);
  const online = useApp((s) => s.partnerOnline);
  const pair = useApp((s) => s.pair);
  const connected = useApp((s) => s.connected);
  useTicker(2000);
  const live = connected || socket.open;
  const linkHint = live ? 'Есть' : navigator.onLine ? 'Подключаемся…' : 'Нет сети';
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <div className="set-person">
        <Avatar user={partner} size={64} />
        <div>
          <b>{partner?.name}</b>
          <span className="muted">{online ? 'в сети' : lastSeenLabel(partner?.lastSeen ?? null)}</span>
        </div>
      </div>
      <div className="set-group">
        <Row label="Связь с сервером" hint={linkHint} />
        {pair && <Row label="Пара создана" hint={dayLabel(pair.createdAt)} />}
      </div>
      <button type="button" className="btn danger block" onClick={() => setConfirm(true)}>
        Разорвать пару
      </button>
      <Note>Переписка, записи и сама пара удалятся с сервера у обоих. Вернуть их будет нельзя.</Note>
      {confirm && (
        <Confirm
          title="Разорвать пару?"
          text="Переписка, голосовые, кружочки и пара будут удалены у обоих. Отменить это нельзя."
          action="Разорвать"
          danger
          onClose={() => setConfirm(false)}
          onConfirm={() => dissolvePair().catch((e) => toast(errorText(e)))}
        />
      )}
    </>
  );
}

// ——— Защита ———

function Security() {
  const pairCode = useApp((s) => s.pairCode);
  const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  const load = () => listDevices().then(setDevices, () => setDevices([]));
  useEffect(() => void load(), []);

  return (
    <>
      <Note>
        Сообщения, голосовые, кружочки, ссылки на фильмы и настройка звонка шифруются на телефоне ключом, который есть
        только у вас двоих. Сервер хранит и пересылает шифр и прочитать его не может.
      </Note>

      <h3 className="set-h">Код пары</h3>
      <div className="digits small" data-testid="pair-code">
        {groupDigits(pairCode)}
      </div>
      <button type="button" className="btn block" onClick={() => void copyText(pairCode, 'Код пары скопирован')}>
        Скопировать код
      </button>
      <Note>
        У партнёра должен быть такой же код. Он же нужен, чтобы войти на новом телефоне через этот: вход придётся
        подтвердить здесь.
      </Note>

      <h3 className="set-h">Телефоны с входом</h3>
      <div className="set-group">
        {devices === null && <Row label="Загрузка…" />}
        {devices?.map((d) => (
          <Row
            key={d.id}
            label={d.label || 'Телефон'}
            hint={d.current ? 'Этот телефон' : lastSeenLabel(d.lastSeen).replace('в сети', 'был в сети')}
          />
        ))}
        {devices?.length === 0 && <Row label="Список не загрузился" hint="Проверьте сеть" />}
      </div>
      {devices && devices.length > 1 && (
        <button type="button" className="btn danger block" onClick={() => setConfirm(true)}>
          Выйти на всех, кроме этого
        </button>
      )}

      <Note>
        Ключ восстановления показывался один раз, при создании пары. Без него и без телефона, где вход уже выполнен,
        переписку не прочитает никто, включая того, кто держит сервер.
      </Note>

      {confirm && (
        <Confirm
          title="Выйти на других телефонах?"
          text="На них придётся войти заново: по ключу восстановления или через этот телефон."
          action="Выйти на остальных"
          danger
          onClose={() => setConfirm(false)}
          onConfirm={async () => {
            try {
              const n = await logoutOthers();
              toast(n ? 'Вход на других телефонах завершён' : 'Других телефонов нет');
              await load();
            } catch (e) {
              toast(errorText(e));
            }
          }}
        />
      )}
    </>
  );
}

// ——— Уведомления ———

function Notifications() {
  const settings = useApp((s) => s.settings);
  const vapid = useApp((s) => s.vapidPublicKey);
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const refresh = () => void pushState().then(setState);
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  const STATE_TEXT: Record<PushState, string> = {
    on: 'Включены на этом телефоне',
    off: 'Выключены на этом телефоне',
    denied: 'Запрещены в настройках телефона. Разрешите уведомления для «Между нами» в системе и вернитесь сюда',
    'need-install': 'Заработают после добавления «Между нами» на экран «Домой»',
    unsupported: isNativeApp() ? 'Разрешите уведомления для «Между нами»' : 'Этот браузер не умеет уведомления',
  };

  return (
    <>
      <div className="set-group">
        <Row label="Уведомления" hint={state ? STATE_TEXT[state] : '…'} />
      </div>
      {state === 'off' && (
        <button
          type="button"
          className="btn primary block"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setState(await enablePush(vapid));
            } catch (e) {
              toast(errorText(e, 'Не удалось включить уведомления'));
            }
            setBusy(false);
          }}
        >
          Включить уведомления
        </button>
      )}
      {state === 'on' && (
        <button
          type="button"
          className="btn block"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await disablePush();
            setState(await pushState());
            setBusy(false);
          }}
        >
          Выключить на этом телефоне
        </button>
      )}
      {isNativeApp() && (
        <Note>Пока приложение свёрнуто, телефон держит связь и показывает уведомления. Текст переписки в них не попадает.</Note>
      )}
      {isIOS && (
        <Note>
          На iPhone уведомления работают только у приложения с экрана «Домой»: «Поделиться» → «На экран „Домой“»,
          затем откройте «Между нами» с иконки и разрешите уведомления.
        </Note>
      )}

      <h3 className="set-h">О чём сообщать</h3>
      <div className="set-group">
        <Row label="Сообщения">
          <Toggle label="Сообщения" checked={settings.notifyMessages} onChange={(v) => save({ notifyMessages: v })} />
        </Row>
        <Row label="Звонки">
          <Toggle label="Звонки" checked={settings.notifyCalls} onChange={(v) => save({ notifyCalls: v })} />
        </Row>
        <Row label="Сердечки">
          <Toggle label="Сердечки" checked={settings.notifyHearts} onChange={(v) => save({ notifyHearts: v })} />
        </Row>
        <Row label="Приглашения в кино">
          <Toggle label="Приглашения в кино" checked={settings.notifyCinema} onChange={(v) => save({ notifyCinema: v })} />
        </Row>
      </div>
      <Note>
        В уведомлении нет текста переписки: на заблокированном экране всегда «Новое сообщение», «Голосовое» или
        «Кружок».
      </Note>
    </>
  );
}

// ——— Звук и вибрация ———

function Sound() {
  const settings = useApp((s) => s.settings);
  return (
    <>
      <div className="set-group">
        <Row
          label="Вибрация"
          hint={
            canVibrate()
              ? 'Сердечко и входящий звонок'
              : 'Этот телефон не даёт сайту вибрировать. Вместо неё — сердца на экране и звук'
          }
        >
          <Toggle
            label="Вибрация"
            checked={canVibrate() && settings.vibration}
            disabled={!canVibrate()}
            onChange={(v) => {
              save({ vibration: v });
              if (v) vibrate([40, 60, 40]);
            }}
          />
        </Row>
        <Row
          label="Звук сердечка"
          hint={canVibrate() ? 'Короткое «тук-тук» при сердечке' : 'Когда вибрации на этом телефоне нет'}
        >
          <Toggle
            label="Звук сердечка"
            checked={settings.heartSound}
            onChange={(v) => {
              save({ heartSound: v });
              if (v) heartSound();
            }}
          />
        </Row>
      </div>
    </>
  );
}

// ——— Звонки ———

type Kind = 'mic' | 'cam' | 'speaker';
const KIND_OF: Record<string, Kind> = { audioinput: 'mic', videoinput: 'cam', audiooutput: 'speaker' };
const KIND_LABEL: Record<Kind, string> = { mic: 'Микрофон', cam: 'Камера', speaker: 'Динамик' };

function Calls() {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const [prefs, setPrefs] = useState({
    mic: devicePrefs.get('mic'),
    cam: devicePrefs.get('cam'),
    speaker: devicePrefs.get('speaker'),
  });
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setList(await navigator.mediaDevices.enumerateDevices());
    } catch {
      setList([]);
    }
  };
  useEffect(() => void load(), []);

  // Пока доступа нет, браузер не называет устройства.
  const granted = list.some((d) => d.label);
  const canPickSpeaker = 'setSinkId' in HTMLMediaElement.prototype;

  const allow = async () => {
    setBusy(true);
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      for (const t of stream.getTracks()) t.stop();
      await load();
    } catch (e) {
      toast(mediaErrorText(e), 5000);
    }
    setBusy(false);
  };

  const select = (kind: Kind) => {
    const options = list.filter((d) => KIND_OF[d.kind] === kind && d.deviceId && d.label);
    if (!options.length || (kind === 'speaker' && !canPickSpeaker)) return null;
    return (
      <label className="field" key={kind}>
        <span>{KIND_LABEL[kind]}</span>
        <select
          className="input"
          value={options.some((o) => o.deviceId === prefs[kind]) ? prefs[kind] : ''}
          onChange={(e) => {
            devicePrefs.set(kind, e.target.value);
            setPrefs({ ...prefs, [kind]: e.target.value });
          }}
        >
          <option value="">Как выберет телефон</option>
          {options.map((o) => (
            <option key={o.deviceId} value={o.deviceId}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <>
      {granted ? (
        <div className="set-form">
          {select('mic')}
          {select('cam')}
          {select('speaker')}
        </div>
      ) : (
        <>
          <Note>Чтобы выбрать микрофон и камеру, разрешите к ним доступ. Телефон спросит об этом один раз.</Note>
          <button type="button" className="btn primary block" disabled={busy} onClick={() => void allow()}>
            Разрешить микрофон и камеру
          </button>
        </>
      )}
      <Note>
        Выбор хранится на этом телефоне и действует со следующего звонка. Разговор идёт напрямую между телефонами и
        не записывается.
      </Note>
    </>
  );
}

// ——— Оформление ———

const THEMES: { id: Theme; title: string }[] = [
  { id: 'dark', title: 'Тёмная' },
  { id: 'light', title: 'Светлая' },
  { id: 'system', title: 'Как в системе' },
];

function WallTile({ id, title, children }: { id: WallpaperId; title: string; children?: ReactNode }) {
  const current = useWallpaper((s) => s.id);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={current === id}
      aria-label={title}
      className="set-wall-btn"
      onClick={() => applyWallpaper(id)}
    >
      <span className="set-wall" data-preview={id}>
        <i className="fake theirs" />
        <i className="fake mine" />
        {children}
      </span>
      <span className="set-wall-title">{title}</span>
    </button>
  );
}

function Appearance() {
  const theme = useApp((s) => s.settings.theme);
  const custom = useWallpaper((s) => s.custom);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      await setCustomWallpaper(f);
    } catch {
      toast('Не удалось открыть картинку. Попробуйте другую');
    }
    setBusy(false);
  };

  return (
    <>
      <div className="set-group" role="radiogroup" aria-label="Тема">
        {THEMES.map((t) => (
          <button
            key={t.id}
            type="button"
            role="radio"
            aria-checked={theme === t.id}
            className="set-row set-radio"
            onClick={() => save({ theme: t.id })}
          >
            <span>{t.title}</span>
            <i />
          </button>
        ))}
      </div>
      <h3 className="set-h">Фон чата</h3>
      <div className="set-walls" role="radiogroup" aria-label="Фон чата">
        {WALLPAPERS.map((w) => (
          <WallTile key={w.id} id={w.id} title={w.title} />
        ))}
        {custom && <WallTile id="custom" title="Своё фото" />}
        <button type="button" className="set-wall-btn" onClick={() => input.current?.click()} disabled={busy}>
          <span className="set-wall upload">
            {busy ? <span className="spinner" /> : <IconPlus size={28} />}
          </span>
          <span className="set-wall-title">{custom ? 'Другое фото' : 'Загрузить своё'}</span>
        </button>
      </div>
      {custom && (
        <button type="button" className="btn ghost set-wall-remove" onClick={() => void removeCustomWallpaper()}>
          Удалить своё фото
        </button>
      )}
      <p className="set-note muted small">Фон хранится только на этом телефоне и на сервер не отправляется.</p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </>
  );
}

// ——— Кино ———

function Cinema() {
  const settings = useApp((s) => s.settings);
  const [volume, setVolume] = useState(settings.cinemaVolume);
  return (
    <>
      <div className="set-group">
        <Row label="Предлагать созвон" hint="Когда вы принимаете приглашение в кино">
          <Toggle
            label="Предлагать созвон"
            checked={settings.cinemaOfferCall}
            onChange={(v) => save({ cinemaOfferCall: v })}
          />
        </Row>
      </div>
      <h3 className="set-h">Громкость фильма по умолчанию</h3>
      <div className="set-card">
        <Slider label="Фильм" value={volume} onChange={setVolume} onCommit={(v) => save({ cinemaVolume: v })} />
      </div>
      <Note>Фильм по умолчанию тише голоса, чтобы партнёра было слышно. Действует для YouTube: у ВК громкость на плеере.</Note>
    </>
  );
}

// ——— Приложение ———

function AppPage() {
  const state = useInstallState();
  const [help, setHelp] = useState(false);
  return (
    <>
      <div className="set-group">
        <Row
          label={state === 'installed' ? '«Между нами» на экране' : '«Между нами» на экран телефона'}
          hint={
            state === 'installed'
              ? 'Приложение установлено и открывается с иконки'
              : 'Открывается с иконки, без строки браузера'
          }
        />
      </div>
      {state === 'prompt' && (
        <button type="button" className="btn primary block" onClick={() => void promptInstall()}>
          <IconDownload size={20} />
          На экран
        </button>
      )}
      {state === 'ios' && (
        <button type="button" className="btn primary block" onClick={() => setHelp(true)}>
          <IconDownload size={20} />
          На экран
        </button>
      )}
      {state === 'manual' && (
        <Note>Откройте меню браузера и выберите «Установить приложение» или «Добавить на главный экран».</Note>
      )}
      <div className="set-group">
        <Row label="Версия" hint={__APP_VERSION__} />
        <Row
          label="Обновление"
          hint={isNativeApp() ? 'Сайт обновляется сам. Новые возможности телефона приходят с новым файлом приложения' : 'Само, при следующем открытии приложения'}
        />
      </div>
      {help && (
        <Dialog onClose={() => setHelp(false)}>
          <h2>«Между нами» на экран «Домой»</h2>
          <ol className="set-steps">
            <li>
              <span className="set-step-icon">
                <IconShare />
              </span>
              Нажмите «Поделиться» в панели Safari
            </li>
            <li>
              <span className="set-step-icon plus">+</span>
              Выберите «На экран „Домой“»
            </li>
            <li>
              <span className="set-step-icon our">♥</span>
              Откройте «Между нами» с иконки и войдите там
            </li>
          </ol>
          <div className="dialog-actions">
            <button type="button" className="btn primary" onClick={() => setHelp(false)}>
              Понятно
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

// ——— Выход и данные ———

function Data() {
  const [ask, setAsk] = useState<'logout' | 'clear' | 'delete' | null>(null);
  const close = () => setAsk(null);
  const guard = (fn: () => Promise<void>, ok?: string) => async () => {
    try {
      await fn();
      if (ok) toast(ok);
    } catch (e) {
      toast(errorText(e, 'Не получилось. Проверьте сеть'));
    }
  };
  return (
    <>
      <button type="button" className="btn block" onClick={() => setAsk('logout')}>
        Выйти с этого телефона
      </button>
      <Note>Ключ и сохранённая переписка сотрутся с этого телефона. На сервере и у партнёра всё останется.</Note>
      <button type="button" className="btn danger block" onClick={() => setAsk('clear')}>
        Удалить переписку
      </button>
      <Note>Сообщения, голосовые и кружочки удалятся у обоих. Пара останется.</Note>
      <button type="button" className="btn danger block" onClick={() => setAsk('delete')}>
        Удалить аккаунт и пару
      </button>
      <Note>С сервера стирается всё: пара, оба профиля, переписка и записи.</Note>

      {ask === 'logout' && (
        <Confirm
          title="Выйти с этого телефона?"
          text="Чтобы войти снова, понадобится ключ восстановления или телефон, где вход уже выполнен."
          action="Выйти"
          danger
          onClose={close}
          onConfirm={guard(logout)}
        />
      )}
      {ask === 'clear' && (
        <Confirm
          title="Удалить переписку?"
          text="Она удалится у обоих. Вернуть её будет нельзя."
          action="Удалить"
          danger
          onClose={close}
          onConfirm={guard(clearHistory, 'Переписка удалена')}
        />
      )}
      {ask === 'delete' && (
        <Confirm
          title="Удалить аккаунт и пару?"
          text="Всё будет стёрто с сервера у обоих. Отменить это нельзя."
          action="Удалить всё"
          danger
          onClose={close}
          onConfirm={guard(dissolvePair)}
        />
      )}
    </>
  );
}

const PAGE_BODY: Record<SettingsPage, () => ReactNode> = {
  profile: Profile,
  pair: Pair,
  security: Security,
  notifications: Notifications,
  sound: Sound,
  calls: Calls,
  appearance: Appearance,
  cinema: Cinema,
  app: AppPage,
  data: Data,
};

export function SettingsScreen() {
  const page = useApp((s) => s.settingsPage);
  const me = useApp((s) => s.me);
  const links = useApp((s) => s.links.length);

  if (page) {
    const Body = PAGE_BODY[page];
    return (
      <div className="screen slide-in" key={page}>
        <TopBar title={PAGES.find((p) => p.id === page)!.title} onBack={() => setApp({ settingsPage: null })} />
        <div className="scroll">
          <div className="set-body">
            <Body />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="screen slide-back">
      <TopBar title="Настройки" />
      <div className="scroll">
        <div className="set-body">
          <button type="button" className="set-me" onClick={() => setApp({ settingsPage: 'profile' })}>
            <Avatar user={me} size={56} />
            <div>
              <b>{me?.name}</b>
              <span className="muted small">Имя и картинка</span>
            </div>
            <IconChevron />
          </button>
          <div className="set-group">
            {PAGES.slice(1).map((p) => (
              <button key={p.id} type="button" className="set-row set-link" onClick={() => setApp({ settingsPage: p.id })}>
                <span className="set-icon">{p.icon}</span>
                <span>{p.title}</span>
                {p.id === 'security' && links > 0 && <span className="set-dot" />}
                <IconChevron />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
