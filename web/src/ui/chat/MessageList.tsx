import { type ReactNode, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SystemBody } from '../../../../shared/types.ts';
import { clock, dayLabel, durationWords, sameDay } from '../../lib/format.ts';
import { type ChatMessage, beginEdit, deleteMessage, loadOlder, retry, toggleReaction, useChat } from '../../state/chat.ts';
import { type StickerPack, stickerOf, useStickers } from '../../state/stickers.ts';
import { StickerMedia } from './StickerMedia.tsx';
import { useApp } from '../../state/store.ts';
import { IconCheck, IconChecks, IconClock, IconHeart, IconLock, IconMinimize } from '../icons.tsx';
import { toast } from '../../state/store.ts';
import { FileBubble, VisualBubble } from './Attachments.tsx';
import { VideoNoteBubble, VoiceBubble } from './Bubbles.tsx';

type Row =
  | { type: 'day'; key: string; label: string }
  | { type: 'system'; key: string; text: string }
  | { type: 'msg'; key: string; m: ChatMessage; group: ChatMessage[]; mine: boolean; hearts: number; tail: boolean };

const GROUP_MS = 5 * 60_000;
const HEART_MS = 60_000;

const topInScroll = (scroll: HTMLElement, node: HTMLElement): number =>
  node.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;

function systemText(body: SystemBody, me: string | undefined): string {
  switch (body.type) {
    case 'pair_created':
      return 'Пара создана. Сообщения зашифрованы';
    case 'call_ended':
      return `${body.video ? 'Видеозвонок' : 'Звонок'} · ${durationWords(body.dur)}`;
    case 'call_missed':
      return body.from === me ? 'Звонок без ответа' : 'Пропущенный звонок';
    case 'cinema_started':
      return 'Начали смотреть вместе';
    default:
      return '';
  }
}

const albumOf = (m: ChatMessage): string | undefined =>
  (m.content.kind === 'photo' || m.content.kind === 'video') && m.local !== 'failed' ? m.content.album : undefined;

function buildRows(messages: ChatMessage[], me: string | undefined): Row[] {
  const rows: Row[] = [];
  /** Предыдущее сообщение той же группы: по нему решается, ставить ли время. */
  let prev: ChatMessage | null = null;
  let day: number | null = null;
  for (const m of messages) {
    if (day === null || !sameDay(day, m.createdAt)) {
      rows.push({ type: 'day', key: `d${m.id}`, label: dayLabel(m.createdAt) });
      day = m.createdAt;
      prev = null;
    }
    if (m.content.kind === 'system') {
      const text = systemText(m.content.body, me);
      if (text) rows.push({ type: 'system', key: m.id, text });
      prev = null;
      continue;
    }
    const mine = m.senderId === me;
    const last = rows.at(-1);
    // Сердечки одного человека за минуту складываются в одну строку «♥ × N».
    if (
      m.content.kind === 'heart' &&
      last?.type === 'msg' &&
      last.m.content.kind === 'heart' &&
      last.mine === mine &&
      m.createdAt - last.m.createdAt < HEART_MS &&
      m.local !== 'failed' &&
      last.m.local !== 'failed'
    ) {
      rows[rows.length - 1] = { ...last, key: last.key, m: { ...m, createdAt: last.m.createdAt }, hearts: last.hearts + m.content.n };
      prev = m;
      continue;
    }
    // Фото и видео одного альбома показываются одной сеткой.
    const album = albumOf(m);
    if (album && last?.type === 'msg' && last.mine === mine && albumOf(last.m) === album && last.m.local !== 'failed') {
      rows[rows.length - 1] = { ...last, m, group: [...last.group, m] };
      prev = m;
      continue;
    }
    if (last?.type === 'msg' && prev && last.mine === mine && m.createdAt - prev.createdAt < GROUP_MS) {
      rows[rows.length - 1] = { ...last, tail: false };
    }
    rows.push({
      type: 'msg',
      key: m.id,
      m,
      group: [m],
      mine,
      hearts: m.content.kind === 'heart' ? Math.max(1, m.content.n) : 0,
      tail: true,
    });
    prev = m;
  }
  return rows;
}

function Status({ m }: { m: ChatMessage }) {
  if (m.local === 'sending') {
    return (
      <span className="st" aria-label="Отправляется">
        <IconClock size={14} />
      </span>
    );
  }
  if (m.readAt) {
    return (
      <span className="st read" aria-label="Прочитано">
        <IconChecks size={16} />
      </span>
    );
  }
  if (m.deliveredAt) {
    return (
      <span className="st" aria-label="Доставлено">
        <IconChecks size={16} />
      </span>
    );
  }
  return (
    <span className="st" aria-label="Отправлено">
      <IconCheck size={16} />
    </span>
  );
}

type MsgRow = Extract<Row, { type: 'msg' }>;

/** Строка перерисовывается, только если изменилось само сообщение или его место в группе. */
function sameRow(a: { row: MsgRow; packs: StickerPack[] }, b: { row: MsgRow; packs: StickerPack[] }): boolean {
  const x = a.row;
  const y = b.row;
  return (
    a.packs === b.packs &&
    x.tail === y.tail &&
    x.hearts === y.hearts &&
    x.mine === y.mine &&
    x.group.length === y.group.length &&
    x.group.every((m, i) => m === y.group[i]) &&
    (x.m === y.m ||
      (x.hearts > 1 &&
        x.m.id === y.m.id &&
        x.m.local === y.m.local &&
        x.m.readAt === y.m.readAt &&
        x.m.deliveredAt === y.m.deliveredAt &&
        x.m.editedAt === y.m.editedAt &&
        x.m.deletedAt === y.m.deletedAt &&
        (x.m.reactions ?? []).length === (y.m.reactions ?? []).length))
  );
}

const REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'];

const Message = memo(function Message({
  row,
  packs,
  onHold,
}: {
  row: MsgRow;
  packs: StickerPack[];
  onHold: (id: string, x: number, y: number) => void;
}) {
  const { m, mine, tail } = row;
  const c = m.content;
  const [fresh] = useState(() => Date.now() - m.createdAt < 4000);
  let body: ReactNode;
  let bare = false;
  let overlay = false;

  switch (c.kind) {
    case 'deleted':
      body = <div className="bubble text muted">Сообщение удалено</div>;
      break;
    case 'text':
      body = <div className="bubble text">{c.t}</div>;
      break;
    case 'sticker': {
      const s = stickerOf(packs, c.pack, c.id);
      bare = true;
      body = s ? (
        <div className="sticker">
          <StickerMedia src={s.src} alt={s.alt} size={152} />
        </div>
      ) : (
        <div className="bubble text muted">Стикер</div>
      );
      break;
    }
    case 'heart':
      bare = true;
      body = (
        <div className="heart-line" aria-label={`Сердечко × ${row.hearts}`}>
          <IconHeart size={26} />
          {row.hearts > 1 && <span>× {row.hearts}</span>}
        </div>
      );
      break;
    case 'voice':
      body = (
        <div className="bubble media">
          <VoiceBubble m={m} media={c.media} mime={c.mime} dur={c.dur} wave={Array.isArray(c.wave) ? c.wave : []} />
        </div>
      );
      break;
    case 'video_note':
      bare = true;
      body = <VideoNoteBubble m={m} media={c.media} mime={c.mime} dur={c.dur} thumb={c.thumb} />;
      break;
    case 'photo':
    case 'video': {
      const cap = row.group.some((x) => (x.content as { cap?: string }).cap);
      overlay = !cap;
      body = <VisualBubble items={row.group} />;
      break;
    }
    case 'file':
      body = <FileBubble c={c} />;
      break;
    default:
      body = (
        <div className="bubble text broken">
          <IconLock size={16} />
          Сообщение не удалось расшифровать
        </div>
      );
  }

  const vnote = c.kind === 'video_note';
  const heard = mine && (c.kind === 'voice' || vnote) && m.listenedAt;
  const reactions = m.reactions ?? [];
  const hold = useRef({ t: 0, x: 0, y: 0 });
  const arm = (x: number, y: number) => {
    if (c.kind === 'deleted' || m.local === 'sending') return;
    hold.current.x = x;
    hold.current.y = y;
    clearTimeout(hold.current.t);
    hold.current.t = window.setTimeout(() => onHold(m.id, x, y), 420);
  };
  return (
    <div
      className={`msg ${mine ? 'mine' : 'theirs'} ${bare ? 'bare' : ''} ${vnote ? 'vnote-msg' : ''} ${tail ? 'tail' : ''} ${overlay ? 'over' : ''} ${fresh ? 'fresh' : ''}`}
      data-id={m.id}
      onPointerDown={(e) => {
        if (e.button > 0) return;
        arm(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (Math.hypot(e.clientX - hold.current.x, e.clientY - hold.current.y) > 12) clearTimeout(hold.current.t);
      }}
      onPointerUp={() => clearTimeout(hold.current.t)}
      onPointerCancel={() => clearTimeout(hold.current.t)}
      onContextMenu={(e) => {
        e.preventDefault();
        clearTimeout(hold.current.t);
        if (c.kind !== 'deleted' && m.local !== 'sending') onHold(m.id, e.clientX, e.clientY);
      }}
    >
      {body}
      {reactions.length > 0 && (
        <div className="msg-reacts">
          {reactions.map((r) => (
            <button key={r.userId} type="button" className="msg-react" onClick={() => void toggleReaction(m.id, r.emoji)}>
              {r.emoji}
            </button>
          ))}
        </div>
      )}
      {m.local === 'failed' ? (
        <button type="button" className="msg-failed" onClick={() => void retry(m.id)}>
          Не отправлено. Повторить
        </button>
      ) : (
        tail && (
          <div className="msg-meta">
            {heard && <span>прослушано ·</span>}
            <span>
              {clock(m.createdAt)}
              {m.editedAt ? ' · изм.' : ''}
            </span>
            {mine && <Status m={m} />}
          </div>
        )
      )}
    </div>
  );
}, sameRow);

function MessageMenu({
  id,
  x,
  y,
  me,
  onClose,
}: {
  id: string;
  x: number;
  y: number;
  me: string | undefined;
  onClose: () => void;
}) {
  const m = useChat((s) => s.messages.find((item) => item.id === id));
  if (!m || m.content.kind === 'deleted') return null;
  const mine = m.senderId === me && m.local === 'sent';
  const left = Math.min(Math.max(12, x - 120), window.innerWidth - 250);
  const top = Math.min(Math.max(12, y - 88), window.innerHeight - 180);
  return (
    <div className="msg-menu-back" onPointerDown={onClose}>
      <div className="msg-menu" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()} role="menu">
        <div className="msg-menu-reacts">
          {REACTIONS.map((e) => (
            <button
              key={e}
              type="button"
              onClick={() => {
                void toggleReaction(id, e).catch(() => toast('Не удалось поставить реакцию'));
                onClose();
              }}
            >
              {e}
            </button>
          ))}
        </div>
        {mine && m.content.kind === 'text' && (
          <button
            type="button"
            onClick={() => {
              beginEdit(id, m.content.kind === 'text' ? m.content.t : '');
              onClose();
            }}
          >
            Изменить
          </button>
        )}
        {mine && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              void deleteMessage(id).catch(() => toast('Не удалось удалить'));
              onClose();
            }}
          >
            Удалить
          </button>
        )}
      </div>
    </div>
  );
}

export function MessageList({ visible }: { visible: boolean }) {
  const messages = useChat((s) => s.messages);
  const loaded = useChat((s) => s.loaded);
  const hasMore = useChat((s) => s.hasMore);
  const loadingOlder = useChat((s) => s.loadingOlder);
  const me = useApp((s) => s.me?.id);
  const packs = useStickers((s) => s.packs);
  const rows = useMemo(() => buildRows(messages, me), [messages, me]);

  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const before = useRef({ height: 0, first: '', last: '', anchorTop: 0 });
  const [away, setAway] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const onHold = useCallback((id: string, x: number, y: number) => setMenu({ id, x, y }), []);

  const toBottom = () => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !visible) return;
    const first = messages[0]?.id ?? '';
    const lastMsg = messages.at(-1);
    const last = lastMsg?.id ?? '';
    const b = before.current;
    const ownNew = last !== b.last && lastMsg?.senderId === me;
    if (stick.current || ownNew) {
      el.scrollTop = el.scrollHeight;
      stick.current = true;
    } else if (b.first && first !== b.first) {
      // Держим на месте сообщение, которое было вверху экрана до подгрузки.
      const anchor = el.querySelector<HTMLElement>(`[data-id="${CSS.escape(b.first)}"]`);
      if (anchor) {
        el.scrollTop += topInScroll(el, anchor) - b.anchorTop;
      } else {
        el.scrollTop += el.scrollHeight - b.height;
      }
    }
    before.current = {
      height: el.scrollHeight,
      first,
      last,
      anchorTop: 0,
    };
  }, [rows, visible, me, messages]);

  // Клавиатура или панель эмодзи изменили высоту ленты: остаёмся у последних сообщений.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stick.current) toBottom();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="list-wrap">
      <div
        ref={box}
        className="list-scroll scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          stick.current = gap < 60;
          setAway(gap > 400);
          if (el.scrollTop < 160 && hasMore && !loadingOlder) {
            const topId = messages[0]?.id;
            if (topId) {
              const anchor = el.querySelector<HTMLElement>(`[data-id="${CSS.escape(topId)}"]`);
              if (anchor) before.current.anchorTop = topInScroll(el, anchor);
            }
            void loadOlder();
          }
        }}
      >
        <div className="list-inner">
        {loadingOlder && (
          <div className="list-loading">
            <div className="spinner" />
          </div>
        )}
        {loaded && !messages.length && (
          <div className="list-empty muted">
            <IconHeart size={40} />
            <p>Здесь будет ваша переписка. Напишите первое сообщение или отправьте сердечко.</p>
          </div>
        )}
        {rows.map((r) =>
          r.type === 'day' ? (
            <div key={r.key} className="day">
              <span>{r.label}</span>
            </div>
          ) : r.type === 'system' ? (
            <div key={r.key} className="sys">
              <span>{r.text}</span>
            </div>
          ) : (
            <Message key={r.key} row={r} packs={packs} onHold={onHold} />
          ),
        )}
        </div>
      </div>
      {menu && (
        <MessageMenu
          id={menu.id}
          x={menu.x}
          y={menu.y}
          me={me}
          onClose={() => setMenu(null)}
        />
      )}
      {away && (
        <button
          type="button"
          className="list-down"
          aria-label="К последним сообщениям"
          onClick={() => {
            stick.current = true;
            toBottom();
          }}
        >
          <IconMinimize />
        </button>
      )}
    </div>
  );
}
