// Вкладка «Кино»: ссылка, приглашение, плеер и разговор рядом.
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api } from '../../lib/api.ts';
import { fileSize } from '../../lib/attach.ts';
import { cinemaFilmIdFromRoom, deleteCinemaFilm, listCinemaFilms, type CinemaFilmItem } from '../../lib/cinema-film.ts';
import { shortUrl } from '../../lib/links.ts';
import { socket } from '../../lib/socket.ts';
import { hangup, setVoiceVolume, startCall, toggleCam, toggleMic, useCall } from '../../state/call.ts';
import { unreadCount, useChat } from '../../state/chat.ts';
import {
  type Room,
  acceptInvite,
  clearCountdown,
  declineInvite,
  dismissOfferCall,
  leaveCinema,
  cinemaLinksEnabled,
  openFilm,
  openLink,
  openSavedFilm,
  pushRoom,
  setFilmVolume,
  startCountdown,
  useCinema,
} from '../../state/cinema.ts';
import { errorText, setApp, toast, useApp } from '../../state/store.ts';
import { canSetVolume, openCallPip } from '../CallUi.tsx';
import { HeartButton } from '../HeartButton.tsx';
import { Avatar, Confirm, Dialog, TopBar } from '../common.tsx';
import {
  IconChat,
  IconFilm,
  IconHeadphones,
  IconLink,
  IconMic,
  IconMicOff,
  IconPhone,
  IconPhoneOff,
  IconExpand,
  IconPause,
  IconPlay,
  IconShrink,
  IconSync,
  IconVideo,
  IconVideoOff,
  IconTrash,
  IconVolume,
} from '../icons.tsx';
import { jumpFilm, toggleFilm } from './controls.ts';
import { cinemaFull, exitCinemaFull, subscribeCinemaFull, toggleCinemaFull, watchCinemaFullscreen } from './full.ts';
import { HostedPlayer } from './HostedPlayer.tsx';
import { VkPlayer } from './VkPlayer.tsx';
import { YouTubePlayer } from './YouTubePlayer.tsx';

const roomTitle = (room: Room): string => room.title || shortUrl(room.url);

function UploadForm({ compact = false, onFinish }: { compact?: boolean; onFinish: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setProgress(0);
    try {
      await openFilm(file, setProgress);
    } finally {
      setBusy(false);
      setProgress(null);
      onFinish();
    }
  };

  return (
    <div className={`cinema-form ${compact ? 'compact' : ''}`}>
      <input
        ref={input}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mkv,.m4v"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void pick(f);
        }}
      />
      <button type="button" className="btn primary block" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? (progress !== null ? `Загрузка ${Math.round(progress * 100)}%` : 'Загрузка…') : compact ? 'Другой фильм' : 'Выбрать фильм'}
      </button>
      {busy && progress !== null && (
        <div className="cinema-upload-bar" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
      {!compact && <p className="muted small center">До 8 ГБ. Для телефонов лучше выбрать MP4 с видео H.264 и звуком AAC.</p>}
    </div>
  );
}

function LinkForm({ compact = false }: { compact?: boolean }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className={`cinema-form ${compact ? 'compact' : ''}`}
      onSubmit={async (e: FormEvent) => {
        e.preventDefault();
        if (!text.trim() || busy) return;
        setBusy(true);
        if (await openLink(text)) setText('');
        setBusy(false);
      }}
    >
      <label className="field">
        {!compact && <span>Ссылка на видео</span>}
        <input
          className="input"
          value={text}
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="vk.com/video… или youtube.com/watch…"
          aria-label="Ссылка на видео"
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <button type="submit" className="btn primary" disabled={!text.trim() || busy}>
        {compact ? 'Открыть' : 'Смотреть вместе'}
      </button>
    </form>
  );
}

function Library({ compact = false }: { compact?: boolean }) {
  const [films, setFilms] = useState<CinemaFilmItem[]>([]);
  const [shared, setShared] = useState<boolean | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useApp((s) => s.tab === 'cinema');
  const connected = useApp((s) => s.connected);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void listCinemaFilms()
      .then((data) => {
        if (!live) return;
        setFilms(data.films);
        setShared(data.shared);
        setFailed(false);
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [active, connected, reload]);

  return (
    <div className="cinema-saved">
      {failed && <button className="btn block" onClick={() => setReload(reload + 1)}>Обновить список фильмов</button>}
      {shared !== null && <>
        <p className="muted small center">
          {shared ? 'Загруженное видео и ваше имя увидят все пользователи сервера.' : 'Загруженное видео доступно только вашей паре.'}
        </p>
        <UploadForm compact={compact} onFinish={() => setReload((n) => n + 1)} />
      </>}
      {!failed && shared === null && <p className="muted small center">Загружаем список фильмов…</p>}
      {films.length > 0 && <p className="muted small center">{shared ? 'Общая библиотека' : 'Ваши фильмы'}</p>}
      <ul className="cinema-saved-list">
        {films.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              className="btn block cinema-saved-btn"
              disabled={openId !== null || !connected}
              onClick={async () => {
                setOpenId(f.id);
                await openSavedFilm(f);
                setOpenId(null);
              }}
            >
              <span className="cinema-saved-name">{f.name}</span>
              <span className="muted small">
                {fileSize(f.size)}
                {shared && f.uploader ? ` · ${f.uploader}` : ''}
                {shared && f.own === false ? ' · из общей библиотеки' : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Empty() {
  return (
    <div className="scroll">
      <div className="cinema-empty">
        <div className="cinema-badge">
          <IconFilm size={44} />
        </div>
        <h2>Кино вместе</h2>
        <p className="muted center">
          Выберите фильм и смотрите вместе. Пауза и перемотка синхронизируются у обоих.
        </p>
        <Library />
        {cinemaLinksEnabled && (
          <>
            <p className="muted small center">Или ссылка ВК / YouTube</p>
            <LinkForm />
          </>
        )}
        <p className="cinema-tip">
          <IconHeadphones size={18} />
          В наушниках голос чище: звук фильма из динамика попадает в микрофон.
        </p>
      </div>
    </div>
  );
}

function InviteCard({ room, rejoin }: { room: Room; rejoin: boolean }) {
  const partner = useApp((s) => s.partner);
  const me = useApp((s) => s.me?.id);
  const [busy, setBusy] = useState(false);
  return (
    <div className="scroll">
      <div className="cinema-invite">
        <div className="cinema-invite-hero">
          {rejoin ? (
            <div className="cinema-badge">
              <IconFilm size={40} />
            </div>
          ) : (
            <Avatar user={partner} size={88} />
          )}
          <p className="cinema-invite-kicker">{rejoin ? 'Комната открыта' : 'Приглашение в кино'}</p>
          <h2>{rejoin ? 'Просмотр уже идёт' : `${partner?.name ?? 'Партнёр'} зовёт смотреть`}</h2>
          <p className="cinema-invite-film">{roomTitle(room)}</p>
        </div>
        <div className="cinema-invite-actions">
          <button
            type="button"
            className="btn primary block"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await acceptInvite();
              setBusy(false);
            }}
          >
            {rejoin ? 'Вернуться к просмотру' : 'Смотреть вместе'}
          </button>
          {rejoin ? (
            room.host === me && (
              <button type="button" className="btn ghost block" onClick={() => leaveCinema(true)}>
                Закрыть кино
              </button>
            )
          ) : (
            <button type="button" className="btn ghost block" onClick={declineInvite}>
              Не сейчас
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Отсчёт 3…2…1 по часам сервера: у обоих ноль наступает в один момент. */
function Countdown({ at, isHost }: { at: number; isHost: boolean }) {
  const [left, setLeft] = useState(() => at - socket.serverNow());
  useEffect(() => {
    let pushed = false;
    const timer = window.setInterval(() => {
      const ms = at - socket.serverNow();
      setLeft(ms);
      if (ms <= 0 && !pushed) {
        pushed = true;
        if (isHost) void pushRoom({ status: 'playing', t: 0 });
      }
      if (ms < -2500) clearCountdown();
    }, 100);
    return () => clearInterval(timer);
  }, [at, isHost]);
  // Первые доли секунды уходят на дорогу до партнёра: счёт всё равно начинается с трёх.
  const n = Math.min(3, Math.ceil(left / 1000));
  return (
    <div className="countdown" role="status" aria-live="assertive">
      {n > 0 ? <b key={n}>{n}</b> : <b className="go">Play!</b>}
      <span>{n > 0 ? 'Приготовьтесь нажать play на плеере' : 'Нажмите play на плеере'}</span>
    </div>
  );
}

export function Slider({
  label,
  value,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
}) {
  return (
    <label className="slider">
      <span>
        <IconVolume size={18} />
        {label}
      </span>
      <input
        type="range"
        min={0}
        max={100}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={(e) => onCommit?.(Number(e.currentTarget.value))}
        onKeyUp={(e) => onCommit?.(Number(e.currentTarget.value))}
      />
      <em>{value}%</em>
    </label>
  );
}

function CallPanel() {
  const phase = useCall((s) => s.phase);
  const micOn = useCall((s) => s.micOn);
  const camOn = useCall((s) => s.camOn);
  const hasLocal = useCall((s) => !!s.local);
  const me = useApp((s) => s.me?.id);
  const unread = useChat((s) => unreadCount(s.messages, me));
  const talking = phase !== 'idle';

  return (
    <div className="cinema-bar">
      {talking ? (
        <>
          <button
            type="button"
            className={`bar-btn ${micOn ? '' : 'off'}`}
            disabled={!hasLocal}
            onClick={toggleMic}
            aria-label={micOn ? 'Выключить микрофон' : 'Включить микрофон'}
          >
            {micOn ? <IconMic /> : <IconMicOff />}
          </button>
          <button
            type="button"
            className={`bar-btn ${camOn ? '' : 'off'}`}
            disabled={!hasLocal}
            onClick={() => void toggleCam()}
            aria-label={camOn ? 'Выключить камеру' : 'Включить камеру'}
          >
            {camOn ? <IconVideo /> : <IconVideoOff />}
          </button>
        </>
      ) : (
        <button type="button" className="bar-btn wide" onClick={() => void startCall(false, { minimized: true })}>
          <IconPhone />
          Созвониться
        </button>
      )}
      <HeartButton className="in-bar" />
      <button type="button" className="bar-btn" onClick={() => setApp({ cinemaChat: true })} aria-label="Открыть чат">
        <IconChat />
        {unread > 0 && <span className="badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {talking && (
        <button type="button" className="bar-btn" onClick={() => openCallPip()} aria-label="Окно в окне">
          <IconExpand />
        </button>
      )}
      {talking && (
        <button type="button" className="bar-btn end" onClick={hangup} aria-label="Завершить звонок">
          <IconPhoneOff />
        </button>
      )}
    </div>
  );
}

/** Пауза, пуск и перемотка на 10 секунд. Работают у обоих: второй увидит то же самое. */
function FilmBar({ status, stalled }: { status: Room['status']; stalled: boolean }) {
  const playing = status === 'playing';
  return (
    <div className="film-bar">
      <button type="button" className="film-btn" disabled={stalled || status === 'waiting'} onClick={() => jumpFilm(-10)} aria-label="Назад на 10 секунд">
        −10
      </button>
      <button type="button" className="film-btn main" disabled={stalled} onClick={toggleFilm} aria-label={playing ? 'Пауза' : 'Смотреть'}>
        {playing ? <IconPause size={26} /> : <IconPlay size={26} />}
        <span>{playing ? 'Пауза' : 'Смотреть'}</span>
      </button>
      <button type="button" className="film-btn" disabled={stalled || status === 'waiting'} onClick={() => jumpFilm(10)} aria-label="Вперёд на 10 секунд">
        +10
      </button>
      <button
        type="button"
        className="film-btn"
        onClick={toggleCinemaFull}
        aria-label={cinemaFull() ? 'Выйти из полного экрана' : 'Полный экран'}
      >
        {cinemaFull() ? <IconShrink size={22} /> : <IconExpand size={22} />}
      </button>
    </div>
  );
}

function Watching({ room }: { room: Room }) {
  const me = useApp((s) => s.me);
  const partner = useApp((s) => s.partner);
  const partnerIn = useCinema((s) => s.partnerIn);
  const countdownAt = useCinema((s) => s.countdownAt);
  const filmVolume = useCinema((s) => s.filmVolume);
  const offerCall = useCinema((s) => s.offerCall);
  const voiceVolume = useCall((s) => s.voiceVolume);
  const talking = useCall((s) => s.phase !== 'idle');
  const stalled = useCinema((s) => s.stalled);
  const [another, setAnother] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [confirmDeleteFilm, setConfirmDeleteFilm] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [vkManual, setVkManual] = useState(false);
  const [filmOwn, setFilmOwn] = useState(false);
  const isHost = room.host === me?.id;
  const filmId = cinemaFilmIdFromRoom(room);
  const vk = room.link?.source === 'vk';
  const file = room.link?.source === 'file' || !!filmId;

  useEffect(() => setAnother(false), [room.url]);
  useEffect(() => setVkManual(false), [room.url]);
  useEffect(() => {
    setFilmOwn(false);
    setConfirmDeleteFilm(false);
    if (!filmId) return;
    let live = true;
    void api<{ own?: boolean }>('GET', `/api/cinema/films/${filmId}/meta`)
      .then((meta) => { if (live) setFilmOwn(meta.own !== false); })
      .catch(() => {});
    return () => { live = false; };
  }, [filmId]);

  const player = (
    <div className={`player ${file ? 'player-file' : ''}`}>
      {room.link?.source === 'youtube' ? (
        <YouTubePlayer link={room.link} />
      ) : room.link?.source === 'vk' ? (
        <VkPlayer link={room.link} onManual={setVkManual} />
      ) : filmId ? (
        <HostedPlayer key={filmId} filmId={filmId} />
      ) : (
        <div className="player-error">Фильм не открылся. Попросите открыть кино заново.</div>
      )}
      {countdownAt && vkManual && <Countdown at={countdownAt} isHost={isHost} />}
      {stalled && <div className="player-stall">Связь прервалась. Фильм на паузе</div>}
    </div>
  );

  const details = (
    <div className="cinema-info">
          <div className="cinema-title">
            <b>{roomTitle(room)}</b>
            <span className="muted small">
              {partnerIn ? `${partner?.name ?? 'Партнёр'} смотрит с вами` : `Ждём ${partner?.name ?? 'партнёра'}…`}
            </span>
          </div>

          {vk && vkManual ? (
            <div className="cinema-card">
              <button type="button" className="btn primary block" disabled={!!countdownAt} onClick={() => void startCountdown()}>
                <IconSync size={20} />
                {room.status === 'waiting' ? 'Начать вместе' : 'Синхронизировать'}
              </button>
              <p className="muted small">
                Плеер ВК не ответил странице. Так бывает, когда автор закрыл ролик для других сайтов: попробуйте другую
                ссылку. Этот ролик можно смотреть по счёту: на «ноль» оба нажимают play. Паузу тоже ставьте вместе.
              </p>
            </div>
          ) : file ? (
            <div className="cinema-card">
              <p className="muted small">Управление на видео: касание — пауза, ползунок — перемотка. Изменения сразу у обоих.</p>
            </div>
          ) : (
            <div className="cinema-card">
              <p className="muted small">
                Нажмите на видео или на кнопку под ним: пауза сразу встанет у обоих. Если у кого-то пропадает связь, фильм
                встаёт на паузу у обоих. Другие ролики ВК на плеере не открываются.
              </p>
            </div>
          )}

          <div className="cinema-card">
            {vk && vkManual ? (
              <p className="slider-note">
                <IconVolume size={18} />
                Громкость фильма — на плеере ВК
              </p>
            ) : (
              !file && <Slider label="Фильм" value={filmVolume} onChange={setFilmVolume} />
            )}
            {file && <Slider label="Громкость" value={filmVolume} onChange={setFilmVolume} />}
            {talking && canSetVolume && (
              <Slider label="Голос" value={Math.round(voiceVolume * 100)} onChange={(v) => setVoiceVolume(v / 100)} />
            )}
            {talking && !canSetVolume && (
              <p className="slider-note">
                <IconVolume size={18} />
                Громкость голоса — кнопками телефона
              </p>
            )}
            <p className="cinema-tip">
              <IconHeadphones size={18} />
              В наушниках голос чище: звук фильма из динамика попадает в микрофон.
            </p>
          </div>

          {another ? (
            cinemaLinksEnabled ? (
              <LinkForm compact />
            ) : (
              <Library compact />
            )
          ) : (
            <button type="button" className="btn block" onClick={() => setAnother(true)}>
              <IconLink size={20} />
              {cinemaLinksEnabled ? 'Другое видео' : 'Другой фильм'}
            </button>
          )}
          {file && filmOwn && (
            <button type="button" className="btn danger block" disabled={deleteBusy} onClick={() => setConfirmDeleteFilm(true)}>
              <IconTrash size={20} />
              Удалить фильм с сервера
            </button>
          )}
          <button type="button" className="btn danger block" onClick={() => (isHost ? setConfirm(true) : leaveCinema(false))}>
            {isHost ? 'Закрыть кино' : 'Выйти из кино'}
          </button>
        </div>
  );

  return (
    <>
      {file ? (
        <div className="cinema-watch-scroll scroll">
          {player}
          {details}
        </div>
      ) : (
        <>
          {player}
          {!(vk && vkManual) && <FilmBar status={room.status} stalled={stalled} />}
          <div className="scroll">{details}</div>
        </>
      )}

      <CallPanel />

      {offerCall && !talking && (
        <Dialog onClose={dismissOfferCall}>
          <h2>Созвониться и смотреть?</h2>
          <p className="muted">Голос будет слышно поверх фильма. Камеру можно включить позже.</p>
          <div className="dialog-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                dismissOfferCall();
                void startCall(false, { minimized: true });
              }}
            >
              <IconPhone size={20} />
              Созвониться
            </button>
            <button type="button" className="btn ghost" onClick={dismissOfferCall}>
              Смотреть без звонка
            </button>
          </div>
        </Dialog>
      )}
      {confirm && (
        <Confirm
          title="Закрыть кино?"
          text="Фильм остановится у обоих. Звонок продолжится."
          action="Закрыть"
          onClose={() => setConfirm(false)}
          onConfirm={() => leaveCinema(true)}
        />
      )}
      {confirmDeleteFilm && file && filmId && (
        <Confirm
          title="Удалить фильм?"
          text="Файл сотрётся с сервера безвозвратно. Потом можно загрузить другой. Кино закроется у обоих."
          action="Удалить"
          onClose={() => setConfirmDeleteFilm(false)}
          onConfirm={async () => {
            if (!filmId) return;
            setDeleteBusy(true);
            try {
              await deleteCinemaFilm(filmId);
              setConfirmDeleteFilm(false);
              leaveCinema(true);
              toast('Фильм удалён. Можно загрузить новый');
            } catch (e) {
              toast(errorText(e, 'Не удалось удалить'));
            }
            setDeleteBusy(false);
          }}
        />
      )}
    </>
  );
}

export function CinemaScreen() {
  const room = useCinema((s) => s.room);
  const joined = useCinema((s) => s.joined);
  const invite = useCinema((s) => s.invite);
  const watchFile = joined && !!cinemaFilmIdFromRoom(room);
  const full = useSyncExternalStore(subscribeCinemaFull, cinemaFull, cinemaFull);
  const active = useApp((s) => s.tab === 'cinema');

  useEffect(() => watchCinemaFullscreen(), []);
  useEffect(() => {
    if ((!joined || !active) && cinemaFull()) exitCinemaFull();
  }, [joined, active]);

  return (
    <div className={`screen cinema ${full ? 'film-full' : ''} ${watchFile ? 'watch-file' : ''}`}>
      <TopBar title="Кино" />
      {room && joined ? (
        <Watching room={room} />
      ) : invite ? (
        <InviteCard room={invite} rejoin={false} />
      ) : room ? (
        <InviteCard room={room} rejoin />
      ) : (
        <Empty />
      )}
    </div>
  );
}

/** Приглашение видно на любой вкладке, пока на него не ответили. */
export function CinemaInviteBanner() {
  const invite = useCinema((s) => s.invite);
  const tab = useApp((s) => s.tab);
  const partner = useApp((s) => s.partner);
  if (!invite || tab === 'cinema') return null;
  return (
    <div className="cinema-banner" role="alert">
      <Avatar user={partner} size={44} />
      <div className="cinema-banner-text">
        <b>{partner?.name ?? 'Партнёр'} зовёт смотреть</b>
        <span>{roomTitle(invite)}</span>
      </div>
      <div className="cinema-banner-actions">
        <button type="button" className="btn ghost" onClick={declineInvite}>
          Не сейчас
        </button>
        <button type="button" className="btn primary" onClick={() => void acceptInvite()}>
          Смотреть
        </button>
      </div>
    </div>
  );
}
