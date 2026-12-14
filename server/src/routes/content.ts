import { createHmac } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.ts';
import { config, limits } from '../config.ts';
import { ctx } from '../ctx.ts';
import { history, sendMessage } from '../messages.ts';
import { allow } from '../ratelimit.ts';
import { B64_RE, HttpError, isUuid, now } from '../util.ts';
import { mediaFile } from './account.ts';

export function registerContentRoutes(app: FastifyInstance): void {
  const auth = { preHandler: requireAuth };

  app.get('/api/health', async () => ({ ok: true, db: ctx.db.kind }));

  // ——— Сообщения ———

  app.get<{ Querystring: { before?: string; after?: string; limit?: string } }>(
    '/api/messages',
    auth,
    async (req) => {
      const num = (v: string | undefined) => (v !== undefined && /^\d{1,15}$/.test(v) ? Number(v) : undefined);
      return history(req.session, {
        before: num(req.query.before),
        after: num(req.query.after),
        limit: num(req.query.limit),
      });
    },
  );

  /** Запасной путь отправки, если сокет в этот момент отвалился. */
  app.post('/api/messages', auth, async (req) => ({ message: await sendMessage(req.session, req.body) }));

  // ——— Голосовые, кружочки, картинка профиля: только шифр ———

  app.post<{ Params: { id: string } }>(
    '/api/media/:id',
    { ...auth, bodyLimit: limits.mediaBytes },
    async (req) => {
      const s = req.session;
      const iv = req.headers['x-iv'];
      const data = req.body;
      if (!isUuid(req.params.id) || typeof iv !== 'string' || iv.length !== 16 || !B64_RE.test(iv)) {
        throw new HttpError(400, 'bad_media', 'Файл не принят');
      }
      if (!Buffer.isBuffer(data) || data.length < 17) throw new HttpError(400, 'bad_media', 'Файл не принят');
      // Открытый MP4 начинается с блока ftyp. Такой файл не берём: запись должна прийти шифром.
      if (data.subarray(4, 8).toString('latin1') === 'ftyp') {
        throw new HttpError(400, 'plain_media', 'Файл должен быть зашифрован на телефоне');
      }
      if (!allow(`media:${s.userId}`, 30, 0.5)) {
        throw new HttpError(429, 'rate', 'Слишком часто. Подождите пару секунд');
      }
      const rows = await ctx.db.query(
        `insert into media (id, pair_id, uploader_id, iv, size, created_at)
         values ($1, $2, $3, $4, $5, $6) on conflict (id) do nothing returning id`,
        [req.params.id, s.pairId, s.userId, iv, data.length, now()],
      );
      if (!rows.length) throw new HttpError(409, 'bad_media', 'Файл не принят');
      const file = mediaFile(req.params.id);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, data, { mode: 0o600 });
      return { ok: true };
    },
  );

  app.get<{ Params: { id: string } }>('/api/media/:id', auth, async (req, reply) => {
    const rows = isUuid(req.params.id)
      ? await ctx.db.query<{ iv: string; size: number }>('select iv, size from media where id = $1 and pair_id = $2', [
          req.params.id,
          req.session.pairId,
        ])
      : [];
    const row = rows[0];
    if (!row) throw new HttpError(404, 'media_gone', 'Файл не найден: возможно, переписку удалили');
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Length', row.size)
      .header('Content-Disposition', 'attachment')
      .header('Cache-Control', 'private, no-store')
      .header('X-Iv', row.iv)
      .send(createReadStream(mediaFile(req.params.id)));
  });

  // ——— Звонок ———

  /** Реквизиты TURN живут пять минут и привязаны к паре. */
  app.get('/api/turn', auth, async (req) => {
    const iceServers: { urls: string[]; username?: string; credential?: string }[] = [];
    if (config.stunUrls.length) iceServers.push({ urls: config.stunUrls });
    if (config.turnUrls.length && config.turnSecret) {
      const username = `${Math.floor(Date.now() / 1000) + limits.turnTtlSec}:${req.session.pairId}`;
      const credential = createHmac('sha1', config.turnSecret).update(username).digest('base64');
      iceServers.push({ urls: config.turnUrls, username, credential });
    }
    return { iceServers, ttl: limits.turnTtlSec };
  });
}
