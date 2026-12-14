// Поле ввода: текст, эмодзи, стикеры, запись голосового и кружка.
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { vibrate } from '../../lib/feedback.ts';
import { mmss } from '../../lib/format.ts';
import { canVibrate } from '../../lib/platform.ts';
import {
  type ActiveRecording,
  MIN_RECORD_SEC,
  RECORD_LIMITS,
  RecordFailed,
  type RecordKind,
  recordMime,
  startRecording,
} from '../../lib/recorder.ts';
import { socket } from '../../lib/socket.ts';
import { useCall } from '../../state/call.ts';
import { MAX_TEXT, cancelEdit, editText, sendRecording, sendText, useEdit } from '../../state/chat.ts';
import { stopPlayback } from '../../state/player.ts';
import { app, toast } from '../../state/store.ts';
import { HeartButton } from '../HeartButton.tsx';
import { useTicker } from '../common.tsx';
import { IconCamera, IconKeyboard, IconLock, IconMic, IconSend, IconSmile, IconTrash } from '../icons.tsx';
import { AttachButton } from './Attachments.tsx';
import { Panel, type PanelTab } from './Panels.tsx';

const HOLD_MS = 200;
const CANCEL_PX = 90;
const LOCK_PX = 70;
const MODE_KEY = 'our.recMode';
const coarse = window.matchMedia('(pointer: coarse)').matches;
const UNSUPPORTED = 'Запись на этом телефоне недоступна: браузер не умеет записывать в нужном формате';

interface RecView {
  kind: RecordKind;
  locked: boolean;
  startedAt: number;
  stream: MediaStream;
}

function recordErrorText(e: unknown, kind: RecordKind): string {
  const name = (e as { name?: string } | null)?.name;
  const what = kind === 'voice' ? 'микрофону' : 'камере и микрофону';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return `Нет доступа к ${what}. Разрешите его для «Между нами» в настройках телефона`;
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return kind === 'voice' ? 'Микрофон не найден' : 'Камера не найдена';
  }
  if (name === 'NotReadableError') return 'Микрофон или камера заняты другим приложением';
  return 'Не удалось начать запись';
}

/** Свой кадр в круге, пока пишется кружок. Затемнение кончается у панели ввода, кнопки остаются яркими. */
function NotePreview({
  rec,
  videoRef,
  composerRef,
}: {
  rec: RecView;
  videoRef: RefObject<HTMLVideoElement | null>;
  composerRef: RefObject<HTMLDivElement | null>;
}) {
  useTicker(200);
  useEffect(() => {
    const el = videoRef.current;
    if (el) el.srcObject = rec.stream;
  }, [rec.stream, videoRef]);

  useLayoutEffect(() => {
    const composer = composerRef.current;
    const shell = composer?.closest('.shell');
    if (!composer || !shell) return;
    const apply = () => {
      const shellBox = shell.getBoundingClientRect();
      const composerBox = composer.getBoundingClientRect();
      const head = shell.querySelector('.chat-head, .chat-sheet-head');
      const topInset = head ? Math.max(0, Math.round(head.getBoundingClientRect().bottom - shellBox.top)) : 0;
      const bottomInset = Math.max(0, Math.round(shellBox.bottom - composerBox.top));
      const root = document.documentElement;
      root.style.setProperty('--note-inset-top', `${topInset}px`);
      root.style.setProperty('--note-inset-bottom', `${bottomInset}px`);
    };
    apply();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', apply);
    window.addEventListener('resize', apply);
    return () => {
      const root = document.documentElement;
      root.style.removeProperty('--note-inset-top');
      root.style.removeProperty('--note-inset-bottom');
      vv?.removeEventListener('resize', apply);
      window.removeEventListener('resize', apply);
    };
  }, [composerRef]);

  const frac = Math.min(1, (Date.now() - rec.startedAt) / 1000 / RECORD_LIMITS.video_note.maxSec);
  const ring = 2 * Math.PI * 48;
  const host = document.querySelector('.shell') ?? document.body;
  return createPortal(
    <div className="note-preview" aria-hidden="true">
      <div className="note-circle">
        <div className="note-mirror">
          <video ref={videoRef} autoPlay muted playsInline />
        </div>
        <svg viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="48" strokeDasharray={ring} strokeDashoffset={ring * (1 - frac)} />
        </svg>
      </div>
    </div>,
    host,
  );
}

function RecTimer({ startedAt }: { startedAt: number }) {
  useTicker(250);
  return <span className="rec-time">{mmss((Date.now() - startedAt) / 1000)}</span>;
}

export function Composer() {
  const [text, setText] = useState('');
  const [panel, setPanel] = useState<PanelTab | null>(null);
  const edit = useEdit();
  const root = useRef<HTMLDivElement>(null);
  const [panelLift, setPanelLift] = useState(false);
  const panelOpen = useRef(0);
  const panelTimer = useRef(0);
  const PANEL_MS = 350;

  const closePanel = useCallback(() => {
    setPanelLift(false);
    clearTimeout(panelTimer.current);
    panelTimer.current = window.setTimeout(() => setPanel(null), PANEL_MS);
  }, []);

  const liftPanel = useCallback(() => {
    setPanelLift(false);
    const a = requestAnimationFrame(() => {
      requestAnimationFrame(() => setPanelLift(true));
    });
    return () => cancelAnimationFrame(a);
  }, []);

  const [mode, setMode] = useState<RecordKind>(() =>
    localStorage.getItem(MODE_KEY) === 'video_note' ? 'video_note' : 'voice',
  );
  const [rec, setRec] = useState<RecView | null>(null);
  const callPhase = useCall((s) => s.phase);

  useEffect(() => {
    if (rec || !panel) setPanelLift(false);
  }, [panel, rec]);

  const area = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const active = useRef<ActiveRecording | null>(null);
  const locked = useRef(false);
  const hold = useRef({ down: false, timer: 0, x: 0, y: 0, pressLocked: false });
  const limitTimer = useRef(0);
  const typing = useRef({ on: false, sentAt: 0, idle: 0 });

  // Поле растёт вместе с текстом, до шести строк.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`;
  }, [text, rec]);

  const setTyping = (on: boolean) => {
    const t = typing.current;
    clearTimeout(t.idle);
    if (on) {
      if (!t.on || Date.now() - t.sentAt > 3000) {
        socket.send({ t: 'typing', on: true });
        t.sentAt = Date.now();
      }
      t.on = true;
      t.idle = window.setTimeout(() => setTyping(false), 4000);
    } else if (t.on) {
      t.on = false;
      socket.send({ t: 'typing', on: false });
    }
  };

  const finish = async (send: boolean) => {
    const a = active.current;
    if (!a) return;
    active.current = null;
    locked.current = false;
    clearTimeout(limitTimer.current);
    let thumb: string | undefined;
    const v = preview.current;
    if (send && a.kind === 'video_note' && v && v.videoWidth) {
      try {
        // Маленький кадр для ленты. Он уходит внутри зашифрованного сообщения.
        const side = Math.min(v.videoWidth, v.videoHeight);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        canvas
          .getContext('2d')!
          .drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, 96, 96);
        thumb = canvas.toDataURL('image/jpeg', 0.5);
      } catch {
        // без кадра кружок тоже уйдёт
      }
    }
    setRec(null);
    if (!send) {
      a.cancel();
      return;
    }
    try {
      const r = await a.stop();
      if (r.duration < MIN_RECORD_SEC) {
        toast('Слишком коротко. Удерживайте кнопку, пока говорите');
        return;
      }
      await sendRecording({ ...r, thumb });
    } catch (e) {
      toast(e instanceof RecordFailed ? UNSUPPORTED : 'Запись не получилась. Попробуйте ещё раз', 5000);
    }
  };

  const begin = async (kind: RecordKind) => {
    if (active.current) return;
    if (useCall.getState().phase !== 'idle') {
      toast('Во время звонка запись недоступна: микрофон и камера заняты разговором');
      return;
    }
    if (!recordMime(kind)) {
      toast(UNSUPPORTED, 5000);
      return;
    }
    stopPlayback();
    let a: ActiveRecording;
    try {
      a = await startRecording(kind);
    } catch (e) {
      toast(recordErrorText(e, kind), 5000);
      return;
    }
    // Пока телефон спрашивал разрешение, палец уже отпустили.
    if (!hold.current.down) {
      a.cancel();
      toast('Удерживайте кнопку, чтобы записать');
      return;
    }
    active.current = a;
    locked.current = false;
    // Телефон пообещал формат, а записать не смог: запись закрывается и объясняет почему.
    a.onFail = () => {
      if (active.current !== a) return;
      active.current = null;
      locked.current = false;
      clearTimeout(limitTimer.current);
      setRec(null);
      toast(UNSUPPORTED, 5000);
    };
    if (canVibrate && app().settings.vibration) vibrate(15);
    setRec({ kind, locked: false, startedAt: Date.now(), stream: a.stream });
    // На пределе запись останавливается сама и сразу уходит.
    limitTimer.current = window.setTimeout(() => void finish(true), RECORD_LIMITS[kind].maxSec * 1000);
  };

  useEffect(
    () => () => {
      clearTimeout(hold.current.timer);
      clearTimeout(limitTimer.current);
      clearTimeout(typing.current.idle);
      active.current?.cancel();
      active.current = null;
    },
    [],
  );

  // Начался звонок: незаконченная запись отменяется, микрофон нужен разговору.
  useEffect(() => {
    if (callPhase !== 'idle' && active.current) void finish(false);
  }, [callPhase]);

  const submit = () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    setTyping(false);
    if (edit.id) {
      void editText(edit.id, t).catch(() => toast('Не удалось изменить сообщение'));
      return;
    }
    void sendText(t);
    // Открытая панель эмодзи остаётся на месте: клавиатура не выскакивает поверх неё.
    if (!panel) area.current?.focus();
  };

  const insertEmoji = (e: string) => {
    const el = area.current;
    const from = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? text.length;
    const next = (text.slice(0, from) + e + text.slice(to)).slice(0, MAX_TEXT);
    setText(next);
    requestAnimationFrame(() => {
      if (el) el.selectionStart = el.selectionEnd = Math.min(next.length, from + e.length);
    });
  };

  useEffect(() => {
    if (!edit.id) return;
    setText(edit.text);
    closePanel();
    area.current?.focus();
  }, [edit.id, edit.text, closePanel]);

  const panelNow = useRef(panel);
  panelNow.current = panel;

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const node = e.target;
      if (!(node instanceof Node) || root.current?.contains(node)) return;
      area.current?.blur();
      if (panelNow.current) closePanel();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [closePanel]);

  const hasText = text.trim().length > 0;
  const busyCall = callPhase !== 'idle';
  const RecIcon = mode === 'voice' ? IconMic : IconCamera;

  return (
    <div className="composer" ref={root}>
      {edit.id && (
        <div className="edit-bar">
          <span>Редактирование</span>
          <button
            type="button"
            onClick={() => {
              cancelEdit();
              setText('');
            }}
          >
            Отмена
          </button>
        </div>
      )}
      {rec?.kind === 'video_note' && <NotePreview rec={rec} videoRef={preview} composerRef={root} />}
      {!rec && <HeartButton className="floating" />}
      <div className={`composer-row${rec ? ' rec' : ''}`}>
        {rec ? (
          <div className="rec-bar" role="status">
            {rec.locked ? (
              <button type="button" className="icon-btn danger" aria-label="Отменить запись" onClick={() => void finish(false)}>
                <IconTrash />
              </button>
            ) : (
              <span className="rec-dot" />
            )}
            <RecTimer startedAt={rec.startedAt} />
            <span className="rec-hint muted">
              {rec.locked ? 'Идёт запись' : '‹ Влево — отмена · вверх — без рук'}
            </span>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="icon-btn"
              aria-label={panel ? 'Клавиатура' : 'Эмодзи и стикеры'}
              onClick={() => {
                if (panel) {
                  clearTimeout(panelTimer.current);
                  closePanel();
                  area.current?.focus();
                } else {
                  clearTimeout(panelTimer.current);
                  area.current?.blur();
                  panelOpen.current += 1;
                  setPanel('emoji');
                  liftPanel();
                }
              }}
            >
              {panel ? <IconKeyboard /> : <IconSmile />}
            </button>
            <textarea
              ref={area}
              className="composer-input"
              rows={1}
              value={text}
              maxLength={MAX_TEXT}
              placeholder="Сообщение"
              aria-label="Сообщение"
              enterKeyHint={coarse ? 'enter' : 'send'}
              onChange={(e) => {
                setText(e.target.value);
                setTyping(e.target.value.trim().length > 0);
              }}
              onFocus={() => {
                if (panel) closePanel();
              }}
              onBlur={() => setTyping(false)}
              onKeyDown={(e) => {
                // С клавиатуры компьютера Enter отправляет, на телефоне переносит строку.
                if (e.key === 'Enter' && !e.shiftKey && !coarse && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <AttachButton />
          </>
        )}

        {hasText && !rec ? (
          <button type="button" className="send-btn swap-in" aria-label="Отправить" onClick={submit}>
            <IconSend />
          </button>
        ) : (
          <div className="rec-wrap">
            {rec && !rec.locked && (
              <span className="rec-lock" aria-hidden="true">
                <IconLock size={18} />
              </span>
            )}
            <button
              type="button"
              className={`send-btn rec ${rec?.locked ? 'as-icon' : rec ? 'live' : ''} ${busyCall ? 'off' : ''}`}
              aria-label={
                rec?.locked
                  ? 'Остановить и отправить'
                  : mode === 'voice'
                    ? 'Голосовое: удерживайте, чтобы записать. Нажмите, чтобы переключить на кружок'
                    : 'Кружок: удерживайте, чтобы записать. Нажмите, чтобы переключить на голосовое'
              }
              onContextMenu={(e) => e.preventDefault()}
              onPointerDown={(e) => {
                if (e.button > 0) return;
                const h = hold.current;
                if (locked.current) {
                  h.pressLocked = true;
                  return;
                }
                e.currentTarget.setPointerCapture(e.pointerId);
                h.down = true;
                h.x = e.clientX;
                h.y = e.clientY;
                h.timer = window.setTimeout(() => {
                  h.timer = 0;
                  void begin(mode);
                }, HOLD_MS);
              }}
              onPointerMove={(e) => {
                const h = hold.current;
                if (!h.down || !active.current || locked.current) return;
                if (e.clientX - h.x < -CANCEL_PX) {
                  h.down = false;
                  void finish(false);
                } else if (e.clientY - h.y < -LOCK_PX) {
                  locked.current = true;
                  h.down = false;
                  setRec((r) => (r ? { ...r, locked: true } : r));
                }
              }}
              onPointerUp={() => {
                const h = hold.current;
                if (h.pressLocked) {
                  h.pressLocked = false;
                  void finish(true);
                  return;
                }
                if (!h.down) return;
                h.down = false;
                if (h.timer) {
                  // Короткое нажатие: микрофон меняется на камеру и обратно.
                  clearTimeout(h.timer);
                  h.timer = 0;
                  if (busyCall) {
                    toast('Во время звонка запись недоступна: микрофон и камера заняты разговором');
                    return;
                  }
                  const next: RecordKind = mode === 'voice' ? 'video_note' : 'voice';
                  setMode(next);
                  localStorage.setItem(MODE_KEY, next);
                  return;
                }
                if (active.current && !locked.current) void finish(true);
              }}
              onPointerCancel={() => {
                const h = hold.current;
                h.pressLocked = false;
                clearTimeout(h.timer);
                h.timer = 0;
                if (h.down && active.current && !locked.current) void finish(false);
                h.down = false;
              }}
            >
              <span key={rec?.locked ? 'send' : mode} className="swap-in">
                {rec?.locked ? <IconSend /> : <RecIcon />}
              </span>
            </button>
          </div>
        )}
      </div>
      <div className={`panel-shell ${panelLift ? 'open' : ''}`} hidden={!!rec} aria-hidden={!panel || !!rec}>
        <div className="panel-inner">
          {panel && !rec && (
            <Panel
              key={panelOpen.current}
              tab={panel}
              setTab={setPanel}
              onEmoji={insertEmoji}
              onSticker={() => {}}
            />
          )}
        </div>
      </div>
    </div>
  );
}
