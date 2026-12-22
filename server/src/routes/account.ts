import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DeviceInfo, MeResponse, Settings } from '../../../shared/types.ts';
import {
  clearSessionCookie,
  createDevice,
  deviceLabel,
  requireAuth,
  setSessionCookie,
  tokenOf,
} from '../auth.ts';
import * as calls from '../calls.ts';
import * as cinema from '../cinema.ts';
import { removeCinemaFilmFiles } from './cinema-films.ts';
import { config, limits } from '../config.ts';
import { ctx } from '../ctx.ts';
import * as hub from '../hub.ts';
import { systemMessage } from '../messages.ts';
import {
  forgetPair,
  pairUsers,
  partnerOf,
  publicUser,
  sendToPair,
  settingsOf,
  toPublicUser,
  type UserRow,
} from '../pairs.ts';
import { vapidPublicKey } from '../push.ts';
import { allow } from '../ratelimit.ts';
import {
  HttpError,
  inviteCode,
  isUuid,
  normalizeInviteCode,
  now,
  safeEqual,
  sha256,
  uuid,
} from '../util.ts';
import { pendingLinks } from '../ws.ts';

const KEY43 = '^[A-Za-z0-9_-]{43}$';
const str = (pattern: string) => ({ type: 'string', pattern }) as const;
const nameSchema = { type: 'string', minLength: 1, maxLength: 60 } as const;

const body = (properties: Record<string, object>, required: string[]) => ({
  body: { type: 'object', additionalProperties: false, properties, required },
});

function cleanName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name || name.length > 40) throw new HttpError(400, 'bad_name', 'Имя: от 1 до 40 символов');
  return name;
}

interface PairRow {
  id: string;
  key_fp: string;
  invite_hash: string | null;
  invite_expires: number | null;
  invite_attempts: number;
  created_at: number;
  joined_at: number | null;
}

export const mediaFile = (id: string): string => path.join(config.dataDir, 'media', id);

async function removeMediaFiles(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => fs.rm(mediaFile(id), { force: true })));
}

const tooMany = () => new HttpError(429, 'rate', 'Слишком много попыток. Попробуйте позже');

export function registerAccountRoutes(app: FastifyInstance): void {
  const auth = { preHandler: requireAuth };
  const label = (req: FastifyRequest) => deviceLabel(req.headers['user-agent']);

  // ——— Пара ———

  app.post<{ Body: { name: string; authSecret: string; pairCode: string; publicKey: string } }>(
    '/api/pair/create',
    {
      schema: body(
        { name: nameSchema, authSecret: str(KEY43), pairCode: str('^[0-9]{12}$'), publicKey: str(KEY43) },
        ['name', 'authSecret', 'pairCode', 'publicKey'],
      ),
    },
    async (req, reply) => {
      if (!allow(`create:${req.ip}`, 20, 20 / 3600)) throw tooMany();
      const name = cleanName(req.body.name);
      const keyFp = sha256(req.body.authSecret);
      const taken = await ctx.db.query('select 1 from pairs where key_fp = $1 or pair_code = $2', [
        keyFp,
        req.body.pairCode,
      ]);
      if (taken.length) throw new HttpError(409, 'pair_exists', 'Такая пара уже есть');

      const code = inviteCode();
      const t = now();
      const pairId = uuid();
      const userId = uuid();
      const expiresAt = t + limits.inviteTtlMs;
      const device = await ctx.db.tx(async (q) => {
        await q.query(
          `insert into pairs (id, key_fp, pair_code, invite_hash, invite_expires, created_at)
           values ($1, $2, $3, $4, $5, $6)`,
          [pairId, keyFp, req.body.pairCode, sha256(code), expiresAt, t],
        );
        await q.query('insert into users (id, pair_id, name, created_at) values ($1, $2, $3, $4)', [
          userId,
          pairId,
          name,
          t,
        ]);
        await q.query('insert into settings (user_id) values ($1)', [userId]);
        return createDevice(q, userId, req.body.publicKey, label(req));
      });
      setSessionCookie(reply, device.token);
      return { invite: { code, expiresAt }, token: device.token };
    },
  );

  app.post<{ Body: { name: string; authSecret: string; code: string; publicKey: string } }>(
    '/api/pair/join',
    {
      schema: body(
        {
          name: nameSchema,
          authSecret: str(KEY43),
          code: { type: 'string', minLength: 1, maxLength: 16 },
          publicKey: str(KEY43),
        },
        ['name', 'authSecret', 'code', 'publicKey'],
      ),
    },
    async (req, reply) => {
      if (!allow(`join:${req.ip}`, 20, 20 / 3600)) throw tooMany();
      const name = cleanName(req.body.name);
      // Пару находим по отпечатку ключа из ссылки. Без ссылки один код ничего не открывает.
      const pairs = await ctx.db.query<PairRow>('select * from pairs where key_fp = $1', [
        sha256(req.body.authSecret),
      ]);
      const pair = pairs[0];
      if (!pair) throw new HttpError(404, 'invite_not_found', 'Приглашение не найдено. Проверьте ссылку');
      if (pair.joined_at) throw new HttpError(409, 'pair_full', 'В этой паре уже двое');
      if (!pair.invite_hash || !pair.invite_expires || pair.invite_expires < now()) {
        throw new HttpError(410, 'invite_expired', 'Код больше не действует. Попросите новый');
      }
      if (!safeEqual(sha256(normalizeInviteCode(req.body.code)), pair.invite_hash)) {
        const attempts = pair.invite_attempts + 1;
        if (attempts >= limits.inviteAttempts) {
          await ctx.db.query('update pairs set invite_hash = null, invite_expires = null where id = $1', [pair.id]);
          throw new HttpError(410, 'invite_burned', 'Слишком много ошибок, код сгорел. Попросите новый');
        }
        await ctx.db.query('update pairs set invite_attempts = $1 where id = $2', [attempts, pair.id]);
        throw new HttpError(403, 'bad_code', 'Код не подошёл');
      }

      const userId = uuid();
      const t = now();
      const device = await ctx.db.tx(async (q) => {
        const claimed = await q.query(
          `update pairs set joined_at = $1, invite_hash = null, invite_expires = null
            where id = $2 and joined_at is null returning id`,
          [t, pair.id],
        );
        if (!claimed.length) throw new HttpError(409, 'pair_full', 'В этой паре уже двое');
        await q.query('insert into users (id, pair_id, name, created_at) values ($1, $2, $3, $4)', [
          userId,
          pair.id,
          name,
          t,
        ]);
        await q.query('insert into settings (user_id) values ($1)', [userId]);
        return createDevice(q, userId, req.body.publicKey, label(req));
      });
      forgetPair(pair.id);
      setSessionCookie(reply, device.token);
      await systemMessage(pair.id, { type: 'pair_created' });
      const partner = await partnerOf(pair.id, userId);
      const me = await publicUser(userId);
      if (partner && me) hub.sendToUser(partner, { t: 'pair:joined', partner: me });
      return { ok: true, token: device.token };
    },
  );

  /** Новый код, если старый устарел или сгорел. Ключ в ссылке остаётся прежним. */
  app.post('/api/pair/invite', auth, async (req) => {
    if (!allow(`invite:${req.session.userId}`, 10, 10 / 3600)) throw tooMany();
    const code = inviteCode();
    const expiresAt = now() + limits.inviteTtlMs;
    const rows = await ctx.db.query(
      `update pairs set invite_hash = $1, invite_expires = $2, invite_attempts = 0
        where id = $3 and joined_at is null returning id`,
      [sha256(code), expiresAt, req.session.pairId],
    );
    if (!rows.length) throw new HttpError(409, 'pair_full', 'В этой паре уже двое');
    return { invite: { code, expiresAt } };
  });

  app.get('/api/me', auth, async (req, reply): Promise<MeResponse> => {
    const s = req.session;
    const users = await ctx.db.query<UserRow>(
      'select id, name, avatar_media, last_seen from users where pair_id = $1',
      [s.pairId],
    );
    const pairs = await ctx.db.query<PairRow>('select * from pairs where id = $1', [s.pairId]);
    const me = users.find((u) => u.id === s.userId);
    const pair = pairs[0];
    if (!me || !pair) throw new HttpError(401, 'auth', 'Нужен вход');
    const partner = users.find((u) => u.id !== s.userId);
    // Продлеваем cookie при каждом открытии, чтобы приложение не разлогинивалось само.
    const token = tokenOf(req);
    if (token) setSessionCookie(reply, token);
    return {
      me: toPublicUser(me),
      partner: partner ? { ...toPublicUser(partner), online: hub.isOnline(partner.id) } : null,
      pair: {
        id: pair.id,
        createdAt: pair.created_at,
        joinedAt: pair.joined_at,
        inviteExpiresAt: pair.invite_hash ? pair.invite_expires : null,
      },
      settings: await settingsOf(s.userId),
      deviceId: s.deviceId,
      vapidPublicKey: vapidPublicKey(),
    };
  });

  /** Разрыв пары стирает всё: людей, телефоны, шифр переписки, файлы, подписки, журнал звонков. */
  app.post('/api/pair/dissolve', auth, async (req, reply) => {
    const { pairId } = req.session;
    const users = await pairUsers(pairId);
    await calls.endForPair(pairId);
    cinema.closeForPair(pairId);
    const media = await ctx.db.query<{ id: string }>('select id from media where pair_id = $1', [pairId]);
    const films = await ctx.db.query<{ id: string }>('select id from cinema_films where pair_id = $1', [pairId]);
    await ctx.db.query('delete from pairs where id = $1', [pairId]);
    await removeMediaFiles(media.map((m) => m.id));
    await removeCinemaFilmFiles(films.map((f) => f.id));
    forgetPair(pairId);
    for (const id of users) hub.kick(id, { t: 'pair:dissolved' });
    clearSessionCookie(reply);
    return { ok: true };
  });

  // ——— Вход с нового телефона ———

  app.post<{ Body: { authSecret: string; publicKey: string; userId?: string } }>(
    '/api/auth/recover',
    {
      schema: body(
        { authSecret: str(KEY43), publicKey: str(KEY43), userId: { type: 'string', format: 'uuid' } },
        ['authSecret', 'publicKey'],
      ),
    },
    async (req, reply) => {
      if (!allow(`recover:${req.ip}`, 20, 20 / 3600)) throw tooMany();
      const pairs = await ctx.db.query<PairRow>('select * from pairs where key_fp = $1', [
        sha256(req.body.authSecret),
      ]);
      const pair = pairs[0];
      if (!pair) throw new HttpError(404, 'pair_not_found', 'Пара с таким ключом не найдена');
      const users = await ctx.db.query<{ id: string; name: string }>(
        'select id, name from users where pair_id = $1 order by created_at',
        [pair.id],
      );
      // Ключ у пары общий, поэтому человек сам говорит, кто он из двоих.
      if (!req.body.userId) return { users };
      if (!users.some((u) => u.id === req.body.userId)) {
        throw new HttpError(404, 'pair_not_found', 'Пара с таким ключом не найдена');
      }
      const device = await createDevice(ctx.db, req.body.userId, req.body.publicKey, label(req));
      setSessionCookie(reply, device.token);
      return { ok: true, token: device.token };
    },
  );

  app.post('/api/auth/logout', auth, async (req, reply) => {
    const s = req.session;
    await ctx.db.query('delete from devices where id = $1', [s.deviceId]);
    hub.kick(s.userId, { t: 'session:revoked' }, [s.deviceId]);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.post('/api/auth/logout-others', auth, async (req) => {
    const s = req.session;
    const rows = await ctx.db.query<{ id: string }>(
      'delete from devices where user_id = $1 and id <> $2 returning id',
      [s.userId, s.deviceId],
    );
    if (rows.length) hub.kick(s.userId, { t: 'session:revoked' }, rows.map((r) => r.id));
    return { removed: rows.length };
  });

  app.get('/api/devices', auth, async (req): Promise<{ devices: DeviceInfo[] }> => {
    const rows = await ctx.db.query<{ id: string; label: string; created_at: number; last_seen: number }>(
      'select id, label, created_at, last_seen from devices where user_id = $1 order by created_at',
      [req.session.userId],
    );
    return {
      devices: rows.map((r) => ({
        id: r.id,
        label: r.label,
        createdAt: r.created_at,
        lastSeen: hub.deviceOnline(req.session.userId, r.id) ? now() : r.last_seen,
        current: r.id === req.session.deviceId,
      })),
    };
  });

  // Новый телефон просит ключ у телефона, который уже в паре.

  app.post<{ Body: { pairCode: string; publicKey: string } }>(
    '/api/link/request',
    { schema: body({ pairCode: str('^[0-9]{12}$'), publicKey: str(KEY43) }, ['pairCode', 'publicKey']) },
    async (req) => {
      if (!allow(`link:${req.ip}`, 10, 10 / 3600)) throw tooMany();
      const pairs = await ctx.db.query<{ id: string }>('select id from pairs where pair_code = $1', [
        req.body.pairCode,
      ]);
      const pair = pairs[0];
      if (!pair) throw new HttpError(404, 'pair_not_found', 'Пара с таким кодом не найдена');
      await ctx.db.query('delete from pending_wraps where expires_at < $1', [now()]);
      const open = await pendingLinks(pair.id);
      if (open.length >= 3) throw tooMany();

      const id = uuid();
      const token = uuid() + uuid();
      const t = now();
      const expiresAt = t + limits.linkTtlMs;
      await ctx.db.query(
        `insert into pending_wraps (id, pair_id, public_key, token_hash, created_at, expires_at)
         values ($1, $2, $3, $4, $5, $6)`,
        [id, pair.id, req.body.publicKey, sha256(token), t, expiresAt],
      );
      await sendToPair(pair.id, {
        t: 'link:request',
        request: { id, publicKey: req.body.publicKey, createdAt: t, expiresAt },
      });
      return { id, token, expiresAt };
    },
  );

  interface WrapRow {
    id: string;
    pair_id: string;
    public_key: string;
    token_hash: string;
    status: string;
    user_id: string | null;
    eph_pub: string | null;
    iv: string | null;
    ct: string | null;
    expires_at: number;
  }

  async function wrapByToken(req: FastifyRequest, id: string): Promise<WrapRow> {
    const token = req.headers['x-link-token'];
    const rows = isUuid(id) ? await ctx.db.query<WrapRow>('select * from pending_wraps where id = $1', [id]) : [];
    const row = rows[0];
    if (!row || typeof token !== 'string' || !safeEqual(sha256(token), row.token_hash) || row.expires_at < now()) {
      throw new HttpError(404, 'link_gone', 'Запрос больше не действует');
    }
    return row;
  }

  app.get<{ Params: { id: string } }>('/api/link/:id', async (req) => {
    const row = await wrapByToken(req, req.params.id);
    if (row.status !== 'approved') return { status: row.status };
    return { status: 'approved', userId: row.user_id, ephPub: row.eph_pub, iv: row.iv, ct: row.ct };
  });

  app.post<{ Params: { id: string }; Body: { userId: string; ephPub: string; iv: string; ct: string } }>(
    '/api/link/:id/approve',
    {
      ...auth,
      schema: body(
        {
          userId: { type: 'string', format: 'uuid' },
          ephPub: str(KEY43),
          iv: str('^[A-Za-z0-9_-]{16}$'),
          ct: str('^[A-Za-z0-9_-]{60,80}$'),
        },
        ['userId', 'ephPub', 'iv', 'ct'],
      ),
    },
    async (req) => {
      const s = req.session;
      if (!(await pairUsers(s.pairId)).includes(req.body.userId)) {
        throw new HttpError(400, 'bad_user', 'Запрос не принят');
      }
      // Сервер получает только конверт. Ключ пары внутри закрыт на ключ нового телефона.
      const rows = isUuid(req.params.id)
        ? await ctx.db.query(
            `update pending_wraps set status = 'approved', user_id = $1, eph_pub = $2, iv = $3, ct = $4
              where id = $5 and pair_id = $6 and status = 'pending' and expires_at > $7 returning id`,
            [req.body.userId, req.body.ephPub, req.body.iv, req.body.ct, req.params.id, s.pairId, now()],
          )
        : [];
      if (!rows.length) throw new HttpError(404, 'link_gone', 'Запрос больше не действует');
      await sendToPair(s.pairId, { t: 'link:closed', id: req.params.id });
      return { ok: true };
    },
  );

  app.post<{ Params: { id: string } }>('/api/link/:id/reject', auth, async (req) => {
    if (!isUuid(req.params.id)) return { ok: true };
    await ctx.db.query(
      `update pending_wraps set status = 'rejected' where id = $1 and pair_id = $2 and status = 'pending'`,
      [req.params.id, req.session.pairId],
    );
    await sendToPair(req.session.pairId, { t: 'link:closed', id: req.params.id });
    return { ok: true };
  });

  app.post<{ Params: { id: string }; Body: { authSecret: string } }>(
    '/api/link/:id/complete',
    { schema: body({ authSecret: str(KEY43) }, ['authSecret']) },
    async (req, reply) => {
      const row = await wrapByToken(req, req.params.id);
      const pairs = await ctx.db.query<{ key_fp: string }>('select key_fp from pairs where id = $1', [row.pair_id]);
      // Войти может только тот, кто действительно раскрыл конверт и получил ключ.
      if (row.status !== 'approved' || !row.user_id || !pairs[0] || !safeEqual(sha256(req.body.authSecret), pairs[0].key_fp)) {
        throw new HttpError(403, 'link_denied', 'Вход не подтверждён');
      }
      const device = await ctx.db.tx(async (q) => {
        const gone = await q.query('delete from pending_wraps where id = $1 returning id', [row.id]);
        if (!gone.length) throw new HttpError(404, 'link_gone', 'Запрос больше не действует');
        return createDevice(q, row.user_id!, row.public_key, label(req));
      });
      setSessionCookie(reply, device.token);
      return { ok: true };
    },
  );

  // ——— Профиль и настройки ———

  app.patch<{ Body: { name?: string; avatar?: string | null } }>(
    '/api/profile',
    {
      ...auth,
      schema: body({ name: nameSchema, avatar: { type: ['string', 'null'], format: 'uuid' } }, []),
    },
    async (req) => {
      const s = req.session;
      if (req.body.name !== undefined) {
        const name = cleanName(req.body.name);
        await ctx.db.query('update users set name = $1 where id = $2', [name, s.userId]);
        for (const c of hub.clientsOf(s.userId)) c.name = name;
      }
      if (req.body.avatar !== undefined) {
        const next = req.body.avatar;
        if (next) {
          const own = await ctx.db.query('select 1 from media where id = $1 and pair_id = $2 and uploader_id = $3', [
            next,
            s.pairId,
            s.userId,
          ]);
          if (!own.length) throw new HttpError(400, 'bad_avatar', 'Картинка не найдена');
        }
        const prev = await ctx.db.query<{ avatar_media: string | null }>(
          'select avatar_media from users where id = $1',
          [s.userId],
        );
        await ctx.db.query('update users set avatar_media = $1 where id = $2', [next, s.userId]);
        const old = prev[0]?.avatar_media;
        if (old && old !== next) {
          await ctx.db.query('delete from media where id = $1 and pair_id = $2', [old, s.pairId]);
          await removeMediaFiles([old]);
        }
      }
      const user = await publicUser(s.userId);
      if (!user) throw new HttpError(401, 'auth', 'Нужен вход');
      await sendToPair(s.pairId, { t: 'profile', user });
      return { user };
    },
  );

  const SETTING_COLUMNS: Record<keyof Settings, string> = {
    notifyMessages: 'notify_messages',
    notifyCalls: 'notify_calls',
    notifyHearts: 'notify_hearts',
    notifyCinema: 'notify_cinema',
    vibration: 'vibration',
    heartSound: 'heart_sound',
    theme: 'theme',
    cinemaOfferCall: 'cinema_offer_call',
    cinemaVolume: 'cinema_volume',
  };
  const bool = { type: 'boolean' } as const;

  app.patch<{ Body: Partial<Settings> }>(
    '/api/settings',
    {
      ...auth,
      schema: body(
        {
          notifyMessages: bool,
          notifyCalls: bool,
          notifyHearts: bool,
          notifyCinema: bool,
          vibration: bool,
          heartSound: bool,
          theme: { type: 'string', enum: ['dark', 'light', 'system'] },
          cinemaOfferCall: bool,
          cinemaVolume: { type: 'integer', minimum: 0, maximum: 100 },
        },
        [],
      ),
    },
    async (req) => {
      await settingsOf(req.session.userId);
      const entries = Object.entries(req.body) as [keyof Settings, unknown][];
      if (entries.length) {
        const sets = entries.map(([k], i) => `${SETTING_COLUMNS[k]} = $${i + 2}`).join(', ');
        await ctx.db.query(`update settings set ${sets} where user_id = $1`, [
          req.session.userId,
          ...entries.map(([, v]) => v),
        ]);
      }
      return { settings: await settingsOf(req.session.userId) };
    },
  );

  // ——— Уведомления ———

  /** Подписку принимаем только от настоящих служб доставки, а не на произвольный адрес. */
  const PUSH_HOSTS = [
    'fcm.googleapis.com',
    'updates.push.services.mozilla.com',
    'push.services.mozilla.com',
    'web.push.apple.com',
    'notify.windows.com',
    'push.apple.com',
  ];

  app.post<{ Body: { endpoint: string; p256dh: string; auth: string; platform?: string } }>(
    '/api/push/subscribe',
    {
      ...auth,
      schema: body(
        {
          endpoint: { type: 'string', maxLength: 1000 },
          p256dh: str('^[A-Za-z0-9_-]{80,100}=?$'),
          auth: str('^[A-Za-z0-9_-]{16,32}={0,2}$'),
          platform: { type: 'string', maxLength: 20 },
        },
        ['endpoint', 'p256dh', 'auth'],
      ),
    },
    async (req) => {
      let host = '';
      try {
        const u = new URL(req.body.endpoint);
        if (u.protocol === 'https:') host = u.hostname;
      } catch {
        // адрес не разобрался
      }
      if (!PUSH_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
        throw new HttpError(400, 'bad_push', 'Уведомления на этом телефоне не подключились');
      }
      const s = req.session;
      await ctx.db.query(
        `insert into push_subscriptions (id, user_id, device_id, endpoint, p256dh, auth, platform, created_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (endpoint) do update
           set user_id = excluded.user_id, device_id = excluded.device_id,
               p256dh = excluded.p256dh, auth = excluded.auth, platform = excluded.platform`,
        [uuid(), s.userId, s.deviceId, req.body.endpoint, req.body.p256dh, req.body.auth, req.body.platform ?? '', now()],
      );
      return { ok: true };
    },
  );

  app.post('/api/push/unsubscribe', auth, async (req) => {
    await ctx.db.query('delete from push_subscriptions where device_id = $1', [req.session.deviceId]);
    return { ok: true };
  });

  // ——— Данные ———

  app.post('/api/messages/clear', auth, async (req) => {
    const { pairId } = req.session;
    const media = await ctx.db.query<{ id: string }>(
      `delete from media
        where pair_id = $1
          and id not in (select avatar_media from users where pair_id = $1 and avatar_media is not null)
        returning id`,
      [pairId],
    );
    await ctx.db.query('delete from messages where pair_id = $1', [pairId]);
    await ctx.db.query('delete from call_log where pair_id = $1', [pairId]);
    await removeMediaFiles(media.map((m) => m.id));
    await sendToPair(pairId, { t: 'history:cleared' });
    return { ok: true };
  });
}
