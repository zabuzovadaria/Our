// Вкладка «Кино»: ссылка, приглашение, плеер и разговор рядом.
import { type FormEvent, useEffect, useState } from 'react';
import { embedUrl, shortUrl } from '../../lib/links.ts';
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
  openLink,
  pushRoom,
  setFilmVolume,
  startCountdown,
  useCinema,
} from '../../state/cinema.ts';
import { setApp, useApp } from '../../state/store.ts';
import { canSetVolume } from '../CallUi.tsx';
import { HeartButton } from '../HeartButton.tsx';
import { Confirm, Dialog, TopBar } from '../common.tsx';
import {
  IconChat,
  IconFilm,
  IconHeadphones,
  IconLink,
  IconMic,
  IconMicOff,
  IconPhone,
  IconPhoneOff,
  IconSync,
  IconVideo,
  IconVideoOff,
  IconVolume,
} from '../icons.tsx';
import { YouTubePlayer } from './YouTubePlayer.tsx';

const roomTitle = (room: Room): string => room.title || shortUrl(room.url);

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

function Empty() {
  return (
    <div className="scroll">
      <div className="cinema-empty">
        <div className="cinema-badge">
          <IconFilm size={44} />
        </div>
        <h2>Кино вместе</h2>
        <p className="muted center">
          Вставьте ссылку на видео ВК или YouTube. Партнёр получит приглашение, и вы будете смотреть один ролик,
          оставаясь на связи.
        </p>
        <LinkForm />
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
      <div className="cinema-empty">
        <div className="cinema-badge">
          <IconFilm size={44} />
        </div>
        <h2>{rejoin ? 'Просмотр идёт' : `${partner?.name ?? 'Партнёр'} зовёт смотреть`}</h2>
        <p className="cinema-what">{roomTitle(room)}</p>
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
          {rejoin ? 'Вернуться к просмотру' : 'Смотреть'}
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
        <button type="button" className="bar-btn end" onClick={hangup} aria-label="Завершить звонок">
          <IconPhoneOff />
        </button>
      )}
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
  const [another, setAnother] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const isHost = room.host === me?.id;
  const hostName = isHost ? 'вы' : (partner?.name ?? 'партнёр');
  const vk = room.link.source === 'vk';

  useEffect(() => setAnother(false), [room.url]);

  return (
    <>
      <div className="player">
        {room.link.source === 'youtube' ? (
          <YouTubePlayer link={room.link} />
        ) : (
          <iframe
            key={room.url}
            title="Плеер ВК Видео"
            src={embedUrl(room.link)}
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        )}
        {countdownAt && <Countdown at={countdownAt} isHost={isHost} />}
      </div>

      <div className="scroll">
        <div className="cinema-info">
          <div className="cinema-title">
            <b>{roomTitle(room)}</b>
            <span className="muted small">
              {partnerIn ? `${partner?.name ?? 'Партнёр'} смотрит с вами` : `Ждём ${partner?.name ?? 'партнёра'}…`} ·
              ведёт: {hostName}
            </span>
          </div>

          {vk ? (
            <div className="cinema-card">
              <button type="button" className="btn primary block" disabled={!!countdownAt} onClick={() => void startCountdown()}>
                <IconSync size={20} />
                {room.status === 'waiting' ? 'Начать вместе' : 'Синхронизировать'}
              </button>
              <p className="muted small">
                Плеером ВК страница управлять не может. На счёт «ноль» оба нажимают play на самом плеере. Паузу тоже
                ставьте вместе, а потом нажмите «Синхронизировать» и запустите с одной минуты.
              </p>
            </div>
          ) : (
            <div className="cinema-card">
              <p className="muted small">
                {isHost
                  ? 'Вы ведёте: ваши play, пауза и перемотка повторяются у партнёра.'
                  : `Ведёт ${hostName}: play, пауза и перемотка повторяются у вас сами.`}
              </p>
              {!isHost && (
                <button type="button" className="btn block" onClick={() => void pushRoom({ host: me!.id })}>
                  Вести мне
                </button>
              )}
            </div>
          )}

          <div className="cinema-card">
            {vk ? (
              <p className="slider-note">
                <IconVolume size={18} />
                Громкость фильма — на плеере ВК
              </p>
            ) : (
              <Slider label="Фильм" value={filmVolume} onChange={setFilmVolume} />
            )}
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
            <LinkForm compact />
          ) : (
            <button type="button" className="btn block" onClick={() => setAnother(true)}>
              <IconLink size={20} />
              Другое видео
            </button>
          )}
          <button type="button" className="btn danger block" onClick={() => (isHost ? setConfirm(true) : leaveCinema(false))}>
            {isHost ? 'Закрыть кино' : 'Выйти из кино'}
          </button>
        </div>
      </div>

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
    </>
  );
}

export function CinemaScreen() {
  const room = useCinema((s) => s.room);
  const joined = useCinema((s) => s.joined);
  const invite = useCinema((s) => s.invite);

  return (
    <div className="screen cinema">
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
      <IconFilm />
      <div>
        <b>{partner?.name ?? 'Партнёр'} зовёт смотреть</b>
        <span className="muted small">{roomTitle(invite)}</span>
      </div>
      <button type="button" className="btn primary" onClick={() => void acceptInvite()}>
        Смотреть
      </button>
      <button type="button" className="btn ghost" onClick={declineInvite}>
        Не сейчас
      </button>
    </div>
  );
}
