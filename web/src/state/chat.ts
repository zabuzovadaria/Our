// Переписка: расшифровка, отправка, очередь без сети, статусы.
import { create } from 'zustand';
import type { MessageKind, OutgoingMessage, ServerEvent, SystemBody, WireMessage } from '../../../shared/types.ts';
import { ApiError, api } from '../lib/api.ts';
import { msgAad, openJson, sealJson } from '../lib/crypto.ts';
import { messageCache, outbox } from '../lib/idb.ts';
import type { Prepared } from '../lib/attach.ts';
import { RECORD_LIMITS, type Recording } from '../lib/recorder.ts';
import { SocketError, socket } from '../lib/socket.ts';
import { encryptToCache, uploadFromCache } from './media.ts';
import { getKey, myId, pairId } from './session.ts';
import { notifyMessage } from '../lib/notify.ts';
import { app, toast } from './store.ts';

export type Content =
  | { kind: 'text'; t: string }
  | { kind: 'sticker'; pack: string; id: string }
  /** p: сердечко из пульса, его анимация уже прошла вживую */
  | { kind: 'heart'; n: number; p?: 1 }
  | { kind: 'voice'; media: string; dur: number; wave: number[]; mime: string }
  /** thumb: маленький кадр, чтобы круг в ленте не был пустым до загрузки */
  | { kind: 'video_note'; media: string; dur: number; mime: string; thumb?: string }
  /** album: общий id у фото и видео, отправленных вместе; cap: подпись */
  | (MediaPayload & { kind: 'photo' })
  | (MediaPayload & { kind: 'video' })
  | (FilePayload & { kind: 'file' })
  | { kind: 'system'; body: SystemBody }
  | { kind: 'deleted' }
  /** не расшифровалось: чужой ключ или подмена */
  | { kind: 'broken' };

export interface ChatMessage extends WireMessage {
  content: Content;
  /** только у своих: ждёт сети, принято сервером, не отправлено */
  local: 'sending' | 'sent' | 'failed';
}

interface MediaPayload {
  media: string;
  mime: string;
  w: number;
  h: number;
  size: number;
  thumb?: string;
  dur?: number;
  name?: string;
  cap?: string;
  album?: string;
}

interface FilePayload {
  media: string;
  mime: string;
  name: string;
  size: number;
  cap?: string;
}

type Payload =
  | { t: string }
  | { pack: string; id: string }
  | { n: number; p?: 1 }
  | { media: string; dur: number; wave?: number[]; mime: string; thumb?: string }
  | MediaPayload
  | FilePayload;

/** Запись в очереди: шифр сообщения и, если есть, файл, который надо сначала загрузить. */
type OutboxItem = OutgoingMessage & { upload?: string };

interface ChatState {
  messages: ChatMessage[];
  hasMore: boolean;
  loaded: boolean;
  loadingOlder: boolean;
}

export const useChat = create<ChatState>(() => ({ messages: [], hasMore: false, loaded: false, loadingOlder: false }));

const PENDING_SEQ = Number.MAX_SAFE_INTEGER;
const PAGE = 60;

async function decode(w: WireMessage, local: ChatMessage['local'] = 'sent'): Promise<ChatMessage> {
  let content: Content = { kind: 'broken' };
  try {
    if (w.deletedAt) {
      content = { kind: 'deleted' };
    } else if (w.kind === 'system') {
      content = { kind: 'system', body: JSON.parse(w.body) as SystemBody };
    } else if (w.senderId && w.iv) {
      const aad = msgAad(pairId(), w.senderId, w.id, w.kind, w.clientTs);
      const p = await openJson<Record<string, unknown>>(getKey(), w.iv, w.body, aad);
      content = { kind: w.kind, ...p } as Content;
    }
  } catch {
    content = { kind: 'broken' };
  }
  return { ...w, content, local };
}

function sortMessages(list: ChatMessage[]): ChatMessage[] {
  return list.sort((a, b) => a.seq - b.seq || a.clientTs - b.clientTs);
}

function upsert(list: ChatMessage[]): void {
  const map = new Map(useChat.getState().messages.map((m) => [m.id, m]));
  for (const m of list) map.set(m.id, m);
  useChat.setState({ messages: sortMessages([...map.values()]) });
}

const pendingWire = (m: OutgoingMessage): WireMessage => ({
  ...m,
  seq: PENDING_SEQ,
  senderId: myId(),
  createdAt: m.clientTs,
  deliveredAt: null,
  readAt: null,
  listenedAt: null,
  editedAt: null,
  deletedAt: null,
  reactions: [],
});

// ——— Загрузка ———

let loading: Promise<void> | null = null;

/** Сначала показываем кэш с телефона, потом сверяемся с сервером. */
export function loadChat(): Promise<void> {
  loading ??= (async () => {
    const cached = await messageCache.all().catch(() => []);
    const queued = (await outbox.all().catch(() => [])) as OutboxItem[];
    const list = await Promise.all([
      ...cached.map((w) => decode(w)),
      ...queued.map((m) => decode(pendingWire(m), 'sending')),
    ]);
    useChat.setState({ messages: sortMessages(list), loaded: true, hasMore: cached.length > 0 });
    await syncChat();
  })().finally(() => {
    loading = null;
  });
  return loading;
}

/** Свежая страница с сервера. Если между ней и кэшем дыра, кэш заменяется. */
export async function syncChat(): Promise<void> {
  if (!app().partner) return;
  let page: { messages: WireMessage[]; hasMore: boolean };
  try {
    page = await api('GET', `/api/messages?limit=${PAGE}`);
  } catch {
    return; // нет сети: остаёмся на кэше
  }
  const fresh = await Promise.all(page.messages.map((w) => decode(w)));
  const current = useChat.getState().messages;
  const known = current.filter((m) => m.seq !== PENDING_SEQ);
  const pending = current.filter((m) => m.seq === PENDING_SEQ && !fresh.some((f) => f.id === m.id));
  const lastKnown = known.at(-1)?.seq ?? 0;
  const firstFresh = fresh[0]?.seq ?? 0;
  const freshIds = new Set(fresh.map((m) => m.id));

  if (!fresh.length) {
    // На сервере пусто: переписку удалили.
    await messageCache.clear().catch(() => {});
    useChat.setState({ messages: pending, hasMore: false, loaded: true });
  } else if (page.hasMore && firstFresh > lastKnown + 1 && known.length) {
    await messageCache.clear().catch(() => {});
    useChat.setState({ messages: sortMessages([...fresh, ...pending]), hasMore: true, loaded: true });
  } else {
    // Сообщения, которых на сервере в этом окне уже нет, из ленты уходят.
    const older = known.filter((m) => m.seq < firstFresh && !freshIds.has(m.id));
    useChat.setState({
      messages: sortMessages([...older, ...fresh, ...pending]),
      hasMore: older.length ? useChat.getState().hasMore : page.hasMore,
      loaded: true,
    });
  }
  await messageCache.put(page.messages).catch(() => {});
  void messageCache.trim().catch(() => {});
  acknowledge();
  void flushOutbox();
}

export async function loadOlder(): Promise<void> {
  const s = useChat.getState();
  const first = s.messages.find((m) => m.seq !== PENDING_SEQ);
  if (!s.hasMore || s.loadingOlder || !first) return;
  useChat.setState({ loadingOlder: true });
  try {
    const page = await api<{ messages: WireMessage[]; hasMore: boolean }>(
      'GET',
      `/api/messages?before=${first.seq}&limit=${PAGE}`,
    );
    upsert(await Promise.all(page.messages.map((w) => decode(w))));
    useChat.setState({ hasMore: page.hasMore });
  } catch (e) {
    if (!(e instanceof ApiError && e.offline)) toast('Не удалось загрузить историю');
  } finally {
    useChat.setState({ loadingOlder: false });
  }
}

export function resetChat(): void {
  useChat.setState({ messages: [], hasMore: false, loaded: false, loadingOlder: false });
}

// ——— Прочитано и доставлено ———

/** Чат сейчас действительно перед глазами. */
export function chatVisible(): boolean {
  const s = app();
  return (
    document.visibilityState === 'visible' && s.phase === 'ready' && (s.tab === 'chat' || s.cinemaChat)
  );
}

/** Сообщаем серверу, что сообщения дошли, а если чат на экране — что прочитаны. */
export function acknowledge(): void {
  const me = app().me?.id;
  if (!me) return;
  const read = chatVisible();
  const incoming = useChat
    .getState()
    .messages.filter((m) => m.senderId && m.senderId !== me && m.seq !== PENDING_SEQ);
  const need = incoming.filter((m) => !m.deliveredAt || (read && !m.readAt));
  if (!need.length) return;
  const upToSeq = Math.max(...need.map((m) => m.seq));
  if (!socket.send({ t: 'message:ack', upToSeq, read })) return;
  const t = Date.now();
  const ids = new Set(need.map((m) => m.id));
  useChat.setState({
    messages: useChat.getState().messages.map((m) =>
      ids.has(m.id) ? { ...m, deliveredAt: m.deliveredAt ?? t, readAt: read ? (m.readAt ?? t) : m.readAt } : m,
    ),
  });
}

export function unreadCount(messages: ChatMessage[], me: string | undefined): number {
  return messages.filter((m) => m.senderId && m.senderId !== me && !m.readAt && m.seq !== PENDING_SEQ).length;
}

export function markListened(id: string): void {
  const m = useChat.getState().messages.find((x) => x.id === id);
  if (!m || m.listenedAt || m.senderId === app().me?.id) return;
  socket.send({ t: 'message:listened', id });
  upsert([{ ...m, listenedAt: Date.now() }]);
}

// ——— Входящие события ———

type HeartHandler = (n: number) => void;
let onHeart: HeartHandler = () => {};
export const setHeartHandler = (fn: HeartHandler): void => void (onHeart = fn);

export async function handleChatEvent(ev: ServerEvent): Promise<void> {
  if (ev.t === 'message:new') {
    const known = useChat.getState().messages.some((m) => m.id === ev.message.id && m.seq !== PENDING_SEQ);
    const m = await decode(ev.message);
    upsert([m]);
    void messageCache.put([ev.message]).catch(() => {});
    void outbox.del(ev.message.id).catch(() => {});
    if (!known && m.senderId && m.senderId !== app().me?.id) {
      if (m.content.kind === 'heart' && !m.content.p) onHeart(m.content.n);
      if (m.content.kind !== 'system' && m.content.kind !== 'deleted' && m.content.kind !== 'broken') {
        notifyMessage(m.content.kind, app().partner?.name ?? 'Партнёр');
      }
      acknowledge();
    }
    return;
  }
  if (ev.t === 'message:status') {
    const byId = new Map(ev.items.map((i) => [i.id, i]));
    const next = useChat.getState().messages.map((m) => {
      const s = byId.get(m.id);
      return s ? { ...m, deliveredAt: s.deliveredAt, readAt: s.readAt, listenedAt: s.listenedAt } : m;
    });
    useChat.setState({ messages: next });
    const changed = next.filter((m) => byId.has(m.id) && m.seq !== PENDING_SEQ);
    void messageCache.put(changed.map(({ content: _c, local: _l, ...w }) => w)).catch(() => {});
    return;
  }
  if (ev.t === 'message:edited') {
    const m = await decode(ev.message);
    upsert([m]);
    void messageCache.put([ev.message]).catch(() => {});
    return;
  }
  if (ev.t === 'message:deleted') {
    const prev = useChat.getState().messages.find((m) => m.id === ev.id);
    if (!prev) return;
    const next = { ...prev, deletedAt: ev.deletedAt, body: '', iv: null, content: { kind: 'deleted' as const } };
    upsert([next]);
    const { content: _c, local: _l, ...w } = next;
    void messageCache.put([w]).catch(() => {});
    return;
  }
  if (ev.t === 'message:reacted') {
    const prev = useChat.getState().messages.find((m) => m.id === ev.id);
    if (!prev) return;
    const next = { ...prev, reactions: ev.reactions };
    upsert([next]);
    const { content: _c, local: _l, ...w } = next;
    void messageCache.put([w]).catch(() => {});
    return;
  }
  if (ev.t === 'history:cleared') {
    await messageCache.clear().catch(() => {});
    await outbox.clear().catch(() => {});
    resetChat();
    useChat.setState({ loaded: true });
  }
}

// ——— Отправка ———

async function deliver(item: OutboxItem): Promise<void> {
  const { upload, ...message } = item;
  try {
    if (upload) await uploadFromCache(upload);
    const res = socket.open
      ? await socket.request<{ message: WireMessage }>({ t: 'message:send', message })
      : await api<{ message: WireMessage }>('POST', '/api/messages', message);
    await outbox.del(item.id).catch(() => {});
    upsert([await decode(res.message)]);
    void messageCache.put([res.message]).catch(() => {});
  } catch (e) {
    const offline = (e instanceof SocketError && e.offline) || (e instanceof ApiError && e.offline);
    // Без сети сообщение остаётся в ленте и уйдёт само, когда сеть вернётся.
    if (offline) return;
    await outbox.del(item.id).catch(() => {});
    const m = useChat.getState().messages.find((x) => x.id === item.id);
    if (m) upsert([{ ...m, local: 'failed' }]);
    toast(e instanceof Error && e.message ? e.message : 'Сообщение не отправлено');
  }
}

let flushing = false;

export async function flushOutbox(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    const items = ((await outbox.all().catch(() => [])) as OutboxItem[]).sort((a, b) => a.clientTs - b.clientTs);
    for (const item of items) await deliver(item);
  } finally {
    flushing = false;
  }
}

let lastTs = 0;

/** Шифрует и ставит в очередь: сообщение сразу видно в ленте, даже без сети. */
async function enqueue(kind: Exclude<MessageKind, 'system'>, payload: Payload, upload?: string): Promise<OutboxItem> {
  const id = crypto.randomUUID();
  // Несколько вложений подряд получают разное время: порядок в ленте не перепутается.
  const clientTs = Math.max(Date.now(), lastTs + 1);
  lastTs = clientTs;
  // Шифруем до того, как сообщение ляжет в очередь или уйдёт в сеть.
  const { iv, body } = await sealJson(getKey(), payload, msgAad(pairId(), myId(), id, kind, clientTs));
  const item: OutboxItem = { id, kind, body, iv, clientTs, ...(upload ? { upload } : {}) };
  upsert([{ ...pendingWire(item), content: { kind, ...payload } as Content, local: 'sending' }]);
  await outbox.put(item).catch(() => {});
  return item;
}

async function send(kind: Exclude<MessageKind, 'system'>, payload: Payload, upload?: string): Promise<void> {
  await deliver(await enqueue(kind, payload, upload));
}

export const MAX_TEXT = 2000;

export function sendText(text: string): Promise<void> {
  const t = text.trim().slice(0, MAX_TEXT);
  return t ? send('text', { t }) : Promise.resolve();
}

export const useEdit = create<{ id: string | null; text: string }>(() => ({ id: null, text: '' }));

export function beginEdit(id: string, text: string): void {
  useEdit.setState({ id, text });
}

export function cancelEdit(): void {
  useEdit.setState({ id: null, text: '' });
}

export async function editText(id: string, text: string): Promise<void> {
  const t = text.trim().slice(0, MAX_TEXT);
  const prev = useChat.getState().messages.find((m) => m.id === id);
  if (!t || !prev || prev.content.kind !== 'text' || prev.senderId !== myId()) return;
  const { iv, body } = await sealJson(getKey(), { t }, msgAad(pairId(), myId(), id, 'text', prev.clientTs));
  const res = await socket.request<{ message: WireMessage }>({ t: 'message:edit', id, body, iv });
  upsert([await decode(res.message)]);
  void messageCache.put([res.message]).catch(() => {});
  cancelEdit();
}

export async function deleteMessage(id: string): Promise<void> {
  await socket.request({ t: 'message:delete', id });
}

export async function toggleReaction(id: string, emoji: string): Promise<void> {
  await socket.request({ t: 'message:react', id, emoji });
}

export const sendSticker = (pack: string, id: string): Promise<void> => send('sticker', { pack, id });

export const sendHeart = (n: number, fromPulse: boolean): Promise<void> =>
  send('heart', fromPulse ? { n, p: 1 } : { n });

export async function sendRecording(rec: Recording): Promise<void> {
  const bytes = new Uint8Array(await rec.blob.arrayBuffer());
  if (bytes.length > RECORD_LIMITS[rec.kind].maxBytes) {
    toast('Запись получилась слишком большой и не отправлена');
    return;
  }
  const media = await encryptToCache(bytes);
  const dur = Math.round(rec.duration * 10) / 10;
  await send(
    rec.kind,
    rec.kind === 'voice'
      ? { media, dur, wave: rec.wave, mime: rec.mime }
      : { media, dur, mime: rec.mime, ...(rec.thumb ? { thumb: rec.thumb } : {}) },
    media,
  );
}

/** Фото, видео и файлы. Фото и видео, выбранные вместе, ложатся в ленту одним альбомом. */
export async function sendAttachments(items: Prepared[], caption: string): Promise<void> {
  const cap = caption.trim().slice(0, MAX_TEXT);
  const visual = items.filter((p) => p.kind !== 'file').length;
  const album = visual > 1 ? crypto.randomUUID() : undefined;
  const queued: OutboxItem[] = [];
  for (const [i, p] of items.entries()) {
    const media = await encryptToCache(p.bytes);
    const extra = { ...(cap && i === 0 ? { cap } : {}) };
    if (p.kind === 'photo') {
      queued.push(
        await enqueue(
          'photo',
          { media, mime: p.mime, w: p.w, h: p.h, size: p.size, thumb: p.thumb, ...extra, ...(album ? { album } : {}) },
          media,
        ),
      );
    } else if (p.kind === 'video') {
      queued.push(
        await enqueue(
          'video',
          {
            media,
            mime: p.mime,
            w: p.w,
            h: p.h,
            size: p.size,
            dur: Math.round(p.dur * 10) / 10,
            name: p.name,
            ...(p.thumb ? { thumb: p.thumb } : {}),
            ...extra,
            ...(album ? { album } : {}),
          },
          media,
        ),
      );
    } else {
      queued.push(await enqueue('file', { media, mime: p.mime, name: p.name, size: p.size, ...extra }, media));
    }
  }
  for (const item of queued) await deliver(item);
}

/** Повторить сообщение, которое сервер не принял. */
export async function retry(id: string): Promise<void> {
  const m = useChat.getState().messages.find((x) => x.id === id);
  if (!m || m.local !== 'failed' || m.content.kind === 'system' || m.content.kind === 'broken' || m.content.kind === 'deleted') return;
  useChat.setState({ messages: useChat.getState().messages.filter((x) => x.id !== id) });
  const { kind, ...payload } = m.content;
  const upload = 'media' in payload ? payload.media : undefined;
  await send(kind, payload as Payload, upload);
}
