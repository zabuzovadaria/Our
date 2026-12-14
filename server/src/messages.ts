import type { MessageKind, OutgoingMessage, SystemBody, WireMessage } from '../../shared/types.ts';
import type { Session } from './auth.ts';
import { limits } from './config.ts';
import { ctx } from './ctx.ts';
import * as hub from './hub.ts';
import { pairUsers, partnerOf } from './pairs.ts';
import { pushTo } from './push.ts';
import { allow } from './ratelimit.ts';
import { B64_RE, HttpError, isUuid, now, uuid } from './util.ts';

interface Row {
  id: string;
  seq: number;
  sender_id: string | null;
  kind: string;
  body: string;
  iv: string | null;
  client_ts: number;
  created_at: number;
  delivered_at: number | null;
  read_at: number | null;
  listened_at: number | null;
}

const toWire = (r: Row): WireMessage => ({
  id: r.id,
  seq: r.seq,
  senderId: r.sender_id,
  kind: r.kind as MessageKind,
  body: r.body,
  iv: r.iv,
  clientTs: r.client_ts,
  createdAt: r.created_at,
  deliveredAt: r.delivered_at,
  readAt: r.read_at,
  listenedAt: r.listened_at,
});

const USER_KINDS = new Set(['text', 'sticker', 'heart', 'voice', 'video_note', 'photo', 'video', 'file']);

/**
 * Сервер принимает только шифр: base64 от AES-GCM и IV на 12 байт.
 * Открытый текст с пробелами или кириллицей эту проверку не проходит.
 */
function parseOutgoing(raw: unknown): OutgoingMessage {
  const m = raw as Partial<OutgoingMessage> | null;
  const bad = () => new HttpError(400, 'bad_message', 'Сообщение не принято');
  if (!m || typeof m !== 'object') throw bad();
  if (!isUuid(m.id) || typeof m.kind !== 'string' || !USER_KINDS.has(m.kind)) throw bad();
  if (typeof m.body !== 'string' || m.body.length < 24 || m.body.length > limits.messageBodyChars) throw bad();
  if (!B64_RE.test(m.body) || m.body.length % 4 !== 0) throw bad();
  if (typeof m.iv !== 'string' || m.iv.length !== 16 || !B64_RE.test(m.iv)) throw bad();
  if (!Number.isSafeInteger(m.clientTs) || m.clientTs! <= 0) throw bad();
  return { id: m.id, kind: m.kind as OutgoingMessage['kind'], body: m.body, iv: m.iv, clientTs: m.clientTs! };
}

const PUSH_BODY: Record<string, string> = {
  text: 'Новое сообщение',
  sticker: 'Стикер',
  voice: 'Голосовое',
  video_note: 'Кружок',
  photo: 'Фото',
  video: 'Видео',
  file: 'Файл',
  heart: 'Сердечко',
};

const lastHeartPush = new Map<string, number>();

function notify(partnerId: string, senderName: string, msg: WireMessage): void {
  // Человек сейчас в приложении: пуш не нужен.
  if (hub.hasVisible(partnerId)) return;
  if (msg.kind === 'heart') {
    const last = lastHeartPush.get(partnerId) ?? 0;
    if (now() - last < limits.heartPushGapMs) return;
    lastHeartPush.set(partnerId, now());
    void pushTo(partnerId, 'hearts', {
      title: senderName,
      body: PUSH_BODY.heart!,
      tag: 'heart',
      url: '/?go=chat',
      renotify: true,
      vibrate: [40, 60, 40],
    });
    return;
  }
  void pushTo(partnerId, 'messages', {
    title: senderName,
    body: PUSH_BODY[msg.kind] ?? PUSH_BODY.text!,
    tag: 'chat',
    url: `/?go=chat&m=${msg.id}`,
    renotify: true,
  });
}

export async function sendMessage(s: Session, raw: unknown): Promise<WireMessage> {
  const m = parseOutgoing(raw);
  const limited =
    m.kind === 'heart' ? !allow(`heart:${s.userId}`, 12, 4) : !allow(`msg:${s.userId}`, 40, 4);
  if (limited) throw new HttpError(429, 'rate', 'Слишком часто. Подождите пару секунд');
  const partner = await partnerOf(s.pairId, s.userId);
  if (!partner) throw new HttpError(409, 'no_partner', 'Второй человек ещё не вошёл');

  const inserted = await ctx.db.query<Row>(
    `insert into messages (id, pair_id, sender_id, kind, body, iv, client_ts, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (id) do nothing
     returning *`,
    [m.id, s.pairId, s.userId, m.kind, m.body, m.iv, m.clientTs, now()],
  );
  if (inserted[0]) {
    const wire = toWire(inserted[0]);
    hub.sendToUser(partner, { t: 'message:new', message: wire });
    hub.sendToUser(s.userId, { t: 'message:new', message: wire }, s.deviceId);
    notify(partner, s.name, wire);
    return wire;
  }
  // Повтор после обрыва сети: то же сообщение уже записано.
  const existing = await ctx.db.query<Row>(
    'select * from messages where id = $1 and pair_id = $2 and sender_id = $3',
    [m.id, s.pairId, s.userId],
  );
  if (!existing[0]) throw new HttpError(409, 'bad_message', 'Сообщение не принято');
  return toWire(existing[0]);
}

/** Служебная строка. Личного содержания в ней нет, поэтому она не шифруется. */
export async function systemMessage(pairId: string, body: SystemBody): Promise<void> {
  const t = now();
  const rows = await ctx.db.query<Row>(
    `insert into messages (id, pair_id, sender_id, kind, body, iv, client_ts, created_at)
     values ($1, $2, null, 'system', $3, null, $4, $4) returning *`,
    [uuid(), pairId, JSON.stringify(body), t],
  );
  const wire = toWire(rows[0]!);
  for (const id of await pairUsers(pairId)) hub.sendToUser(id, { t: 'message:new', message: wire });
}

export async function history(
  s: Session,
  opts: { before?: number; after?: number; limit?: number },
): Promise<{ messages: WireMessage[]; hasMore: boolean }> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  if (opts.after !== undefined) {
    const rows = await ctx.db.query<Row>(
      'select * from messages where pair_id = $1 and seq > $2 order by seq asc limit $3',
      [s.pairId, opts.after, limit + 1],
    );
    return { messages: rows.slice(0, limit).map(toWire), hasMore: rows.length > limit };
  }
  const rows = await ctx.db.query<Row>(
    `select * from messages
      where pair_id = $1 and ($2::bigint is null or seq < $2::bigint)
      order by seq desc limit $3`,
    [s.pairId, opts.before ?? null, limit + 1],
  );
  return { messages: rows.slice(0, limit).reverse().map(toWire), hasMore: rows.length > limit };
}

/** Получатель подтверждает доставку, а если чат на экране — и прочтение. */
export async function ackMessages(s: Session, upToSeq: number, read: boolean): Promise<void> {
  if (!Number.isSafeInteger(upToSeq)) return;
  const rows = await ctx.db.query<Row>(
    `update messages
        set delivered_at = coalesce(delivered_at, $3::bigint),
            read_at = case when $4::boolean then coalesce(read_at, $3::bigint) else read_at end
      where pair_id = $1 and sender_id is not null and sender_id <> $2 and seq <= $5::bigint
        and (delivered_at is null or ($4::boolean and read_at is null))
      returning *`,
    [s.pairId, s.userId, now(), read, upToSeq],
  );
  if (!rows.length) return;
  const items = rows.map((r) => ({
    id: r.id,
    deliveredAt: r.delivered_at,
    readAt: r.read_at,
    listenedAt: r.listened_at,
  }));
  for (const id of await pairUsers(s.pairId)) {
    hub.sendToUser(id, { t: 'message:status', items }, id === s.userId ? s.deviceId : undefined);
  }
}

export async function markListened(s: Session, id: unknown): Promise<void> {
  if (!isUuid(id)) return;
  const rows = await ctx.db.query<Row>(
    `update messages set listened_at = $1
      where id = $2 and pair_id = $3 and sender_id <> $4 and listened_at is null
        and kind in ('voice', 'video_note')
      returning *`,
    [now(), id, s.pairId, s.userId],
  );
  const r = rows[0];
  if (!r) return;
  const items = [{ id: r.id, deliveredAt: r.delivered_at, readAt: r.read_at, listenedAt: r.listened_at }];
  for (const uid of await pairUsers(s.pairId)) {
    hub.sendToUser(uid, { t: 'message:status', items }, uid === s.userId ? s.deviceId : undefined);
  }
}
