import type { FastifyInstance } from 'fastify';
import type { LinkRequestInfo } from '../../shared/types.ts';
import { originAllowed, requireAuth, type Session } from './auth.ts';
import * as calls from './calls.ts';
import * as cinema from './cinema.ts';
import { ctx } from './ctx.ts';
import * as hub from './hub.ts';
import { ackMessages, deleteMessage, editMessage, markListened, sendMessage, toggleReaction } from './messages.ts';
import { partnerOf } from './pairs.ts';
import { allow } from './ratelimit.ts';
import { HttpError, now } from './util.ts';

interface Incoming {
  t?: unknown;
  rid?: unknown;
  [k: string]: unknown;
}

export async function pendingLinks(pairId: string): Promise<LinkRequestInfo[]> {
  const rows = await ctx.db.query<{ id: string; public_key: string; created_at: number; expires_at: number }>(
    `select id, public_key, created_at, expires_at from pending_wraps
      where pair_id = $1 and status = 'pending' and expires_at > $2 order by created_at`,
    [pairId, now()],
  );
  return rows.map((r) => ({ id: r.id, publicKey: r.public_key, createdAt: r.created_at, expiresAt: r.expires_at }));
}

async function hello(c: hub.Client, cameOnline: boolean): Promise<void> {
  const partner = await partnerOf(c.pairId, c.userId);
  let partnerLastSeen: number | null = null;
  if (partner) {
    const rows = await ctx.db.query<{ last_seen: number | null }>('select last_seen from users where id = $1', [
      partner,
    ]);
    partnerLastSeen = rows[0]?.last_seen ?? null;
  }
  hub.send(c, {
    t: 'hello',
    serverTime: now(),
    partnerOnline: partner ? hub.isOnline(partner) : false,
    partnerLastSeen,
    call: calls.callStateFor(c.pairId, c.userId),
    cinema: cinema.roomFor(c.pairId),
    links: await pendingLinks(c.pairId),
  });
  if (partner && cameOnline) hub.sendToUser(partner, { t: 'presence', online: true, lastSeen: null });
}

async function bye(c: hub.Client): Promise<void> {
  hub.removeClient(c);
  calls.onDeviceGone(c.userId, c.pairId, c.deviceId);
  if (hub.isOnline(c.userId)) return;
  const lastSeen = now();
  cinema.onUserOffline(c.userId, c.pairId);
  await ctx.db.query('update users set last_seen = $1 where id = $2', [lastSeen, c.userId]);
  const partner = await partnerOf(c.pairId, c.userId);
  if (!partner) return;
  hub.sendToUser(partner, { t: 'typing', on: false });
  hub.sendToUser(partner, { t: 'heart:pulse', on: false });
  hub.sendToUser(partner, { t: 'presence', online: false, lastSeen });
}

async function dispatch(c: hub.Client, m: Incoming): Promise<unknown> {
  const s: Session = { deviceId: c.deviceId, userId: c.userId, pairId: c.pairId, name: c.name };
  switch (m.t) {
    case 'ping':
      return { serverTime: now() };
    case 'visibility':
      c.visible = m.visible === true;
      return;

    case 'message:send':
      return { message: await sendMessage(s, m.message) };
    case 'message:ack':
      await ackMessages(s, Number(m.upToSeq), m.read === true);
      return;
    case 'message:listened':
      await markListened(s, m.id);
      return;
    case 'message:edit':
      return { message: await editMessage(s, m.id, m.body, m.iv) };
    case 'message:delete':
      await deleteMessage(s, m.id);
      return;
    case 'message:react':
      await toggleReaction(s, m.id, m.emoji);
      return;

    case 'typing':
    case 'heart:pulse': {
      // Пульс: не чаще двух тактов в секунду задаёт клиент, здесь ограничены сами включения.
      if (!allow(`${m.t}:${c.userId}`, 8, 2)) return;
      const partner = await partnerOf(c.pairId, c.userId);
      if (partner) hub.sendToUser(partner, { t: m.t, on: m.on === true });
      return;
    }

    case 'call:invite':
      await calls.invite(s, m.callId, m.video);
      return;
    case 'call:accept':
      return calls.accept(s, m.callId);
    case 'call:decline':
      await calls.decline(s, m.callId);
      return;
    case 'call:hangup':
      await calls.hangup(s, m.callId);
      return;
    case 'call:signal':
      calls.signal(s, m.callId, m.blob);
      return;
    case 'call:rejoin':
      return { alive: calls.rejoin(s, m.callId) };

    case 'cinema:set_link':
      await cinema.setLink(s, m.blob);
      return;
    case 'cinema:accept':
      return { room: await cinema.accept(s) };
    case 'cinema:decline':
      await cinema.decline(s);
      return;
    case 'cinema:state':
      await cinema.relay(s, 'state', m.blob);
      return;
    case 'cinema:countdown':
      await cinema.relay(s, 'countdown', m.blob);
      return;
    case 'cinema:leave':
      await cinema.leave(s, m.close);
      return;

    default:
      throw new HttpError(400, 'unknown', 'Неизвестная команда');
  }
}

export function registerWs(app: FastifyInstance): void {
  app.get(
    '/ws',
    {
      websocket: true,
      preValidation: async (req) => {
        if (!originAllowed(req)) throw new HttpError(403, 'origin', 'Запрос отклонён');
        await requireAuth(req);
      },
    },
    (socket, req) => {
      const s = req.session;
      const c: hub.Client = {
        ws: socket,
        userId: s.userId,
        pairId: s.pairId,
        deviceId: s.deviceId,
        name: s.name,
        visible: false,
        alive: true,
      };
      const cameOnline = !hub.isOnline(s.userId);
      hub.addClient(c);
      cinema.onUserOnline(s.userId, s.pairId);

      socket.on('pong', () => {
        c.alive = true;
      });
      socket.on('error', () => {});
      socket.on('close', () => {
        bye(c).catch((e) => ctx.log.error({ err: (e as Error).message }, 'ws close'));
      });
      socket.on('message', (raw) => {
        let m: Incoming;
        try {
          m = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (!m || typeof m !== 'object') return;
        const rid = typeof m.rid === 'number' ? m.rid : null;
        dispatch(c, m).then(
          (data) => {
            if (rid !== null) hub.send(c, { t: 'ack', rid, ok: true, data });
          },
          (e) => {
            const known = e instanceof HttpError;
            if (!known) ctx.log.error({ err: (e as Error).message, t: m.t }, 'ws handler');
            if (rid !== null) {
              hub.send(c, {
                t: 'ack',
                rid,
                ok: false,
                code: known ? e.code : 'server',
                message: known ? e.message : 'Что-то пошло не так',
              });
            }
          },
        );
      });

      hello(c, cameOnline).catch((e) => ctx.log.error({ err: (e as Error).message }, 'ws hello'));
    },
  );

  // Раз в полминуты проверяем, что телефон на той стороне ещё жив.
  const beat = setInterval(() => {
    for (const c of hub.allClients()) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
  }, 30_000);
  beat.unref();
  app.addHook('onClose', async () => clearInterval(beat));
}
