import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.ts';
import { pairIdForFilmStream, signCinemaStreamToken } from '../cinema-stream-token.ts';
import { config, limits } from '../config.ts';
import { ctx } from '../ctx.ts';
import { allow } from '../ratelimit.ts';
import { HttpError, isUuid, now } from '../util.ts';

const VIDEO_MIME = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-matroska',
  'application/octet-stream',
]);

export function cinemaFilmPath(id: string): string {
  return path.join(config.dataDir, 'cinema', id);
}

export async function removeCinemaFilmFiles(ids: string[]): Promise<void> {
  await Promise.all(ids.map((id) => fs.rm(cinemaFilmPath(id), { force: true })));
}

function parseFilmMime(name: string, mime: string): string {
  const m = mime.split(';')[0]!.trim().toLowerCase();
  if (VIDEO_MIME.has(m) && m !== 'application/octet-stream') return m;
  const ext = path.extname(name).toLowerCase();
  if (ext === '.mp4' || ext === '.m4v') return 'video/mp4';
  if (ext === '.webm') return 'video/webm';
  if (ext === '.mov') return 'video/quicktime';
  if (ext === '.mkv') return 'video/x-matroska';
  throw new HttpError(400, 'bad_film', 'Нужен видеофайл: MP4, WebM, MOV или MKV');
}

function filmVisible(filmPairId: string, viewerPairId: string): boolean {
  return config.cinemaShareAllFilms || filmPairId === viewerPairId;
}

function parseRange(header: string | undefined, size: number): { start: number; end: number } | null {
  if (!header || !header.startsWith('bytes=')) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  let start = m[1] ? Number(m[1]) : NaN;
  let end = m[2] ? Number(m[2]) : NaN;
  if (m[1] === '' && m[2]) {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix)) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    if (!Number.isFinite(start)) start = 0;
    if (!Number.isFinite(end) || end >= size) end = size - 1;
  }
  if (start < 0 || end < start || start >= size) return null;
  return { start, end };
}

export function registerCinemaFilmRoutes(app: FastifyInstance): void {
  const auth = { preHandler: requireAuth };
  const fastChunk = 2 * limits.cinemaFilmChunkBytes;
  const chunkLimit = fastChunk + 64 * 1024;

  app.get('/api/cinema/films', auth, async (req) => {
    const shareAll = config.cinemaShareAllFilms;
    const rows = shareAll
      ? await ctx.db.query<{
          id: string;
          name: string;
          mime: string;
          size: number;
          created_at: number;
          pair_id: string;
          uploader: string | null;
        }>(
          `select f.id, f.name, f.mime, f.size, f.created_at, f.pair_id, u.name as uploader
           from cinema_films f
           left join users u on u.id = f.uploader_id
           where f.ready = true
           order by f.created_at desc
           limit 200`,
        )
      : await ctx.db.query<{
          id: string;
          name: string;
          mime: string;
          size: number;
          created_at: number;
          pair_id: string;
          uploader: string | null;
        }>(
          `select f.id, f.name, f.mime, f.size, f.created_at, f.pair_id, u.name as uploader
           from cinema_films f
           left join users u on u.id = f.uploader_id
           where f.pair_id = $1 and f.ready = true
           order by f.created_at desc
           limit 12`,
          [req.session.pairId],
        );
    return {
      shared: shareAll,
      films: rows.map((r) => ({
        id: r.id,
        name: r.name,
        mime: r.mime,
        size: r.size,
        createdAt: r.created_at,
        own: r.pair_id === req.session.pairId,
        uploader: r.uploader ?? '',
      })),
    };
  });

  app.post<{ Body: { id: string; name: string; size: number; chunkSize?: number; mime?: string } }>(
    '/api/cinema/films',
    auth,
    async (req) => {
      const s = req.session;
      const { id, name, size } = req.body ?? {};
      if (!isUuid(id) || typeof name !== 'string' || !name.trim() || typeof size !== 'number') {
        throw new HttpError(400, 'bad_film', 'Файл не принят');
      }
      if (!Number.isSafeInteger(size) || size < 1 || size > limits.cinemaFilmBytes) {
        throw new HttpError(400, 'too_large', 'Фильм слишком большой: до 8 ГБ');
      }
      const mime = parseFilmMime(name, req.body.mime ?? '');
      if (!allow(`cinema-film:${s.userId}`, 8, 0.2)) {
        throw new HttpError(429, 'rate', 'Слишком часто. Подождите');
      }
      const rows = await ctx.db.query(
        `insert into cinema_films (id, pair_id, uploader_id, name, mime, size, received, ready, created_at)
         values ($1, $2, $3, $4, $5, $6, 0, false, $7)
         on conflict (id) do nothing returning id`,
        [id, s.pairId, s.userId, name.trim().slice(0, 240), mime, size, now()],
      );
      if (!rows.length) throw new HttpError(409, 'bad_film', 'Этот файл уже загружается');
      const file = cinemaFilmPath(id);
      await fs.mkdir(path.dirname(file), { recursive: true });
      const fh = await fs.open(file, 'w');
      try {
        await fh.truncate(size);
      } finally {
        await fh.close();
      }
      await fs.chmod(file, 0o600);
      return { ok: true, chunkSize: req.body.chunkSize === fastChunk ? fastChunk : limits.cinemaFilmChunkBytes };
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/cinema/films/:id',
    { ...auth, bodyLimit: chunkLimit },
    async (req) => {
      const s = req.session;
      const id = req.params.id;
      if (!isUuid(id)) throw new HttpError(400, 'bad_film', 'Файл не принят');
      const range = req.headers['content-range'];
      if (typeof range !== 'string') throw new HttpError(400, 'bad_film', 'Нужен диапазон байтов');
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
      if (!m) throw new HttpError(400, 'bad_film', 'Неверный диапазон');
      const start = Number(m[1]);
      const end = Number(m[2]);
      const total = Number(m[3]);
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(total) || end < start || end >= total) {
        throw new HttpError(400, 'bad_film', 'Неверный диапазон');
      }
      const data = req.body;
      if (!Buffer.isBuffer(data) || data.length !== end - start + 1) {
        throw new HttpError(400, 'bad_film', 'Размер куска не совпал');
      }
      const rows = await ctx.db.query<{ pair_id: string; size: number; received: number; ready: boolean }>(
        'select pair_id, size, received, ready from cinema_films where id = $1',
        [id],
      );
      const row = rows[0];
      if (!row || row.pair_id !== s.pairId) throw new HttpError(404, 'film_gone', 'Фильм не найден');
      if (total !== row.size) throw new HttpError(400, 'bad_film', 'Размер файла не совпал');
      if (row.ready) return { ok: true, received: row.size, ready: true };
      if (start !== row.received) throw new HttpError(409, 'film_offset', 'Загрузка сдвинулась: повторите кусок');
      const file = cinemaFilmPath(id);
      const fh = await fs.open(file, 'r+');
      try {
        let written = 0;
        while (written < data.length) {
          const { bytesWritten } = await fh.write(data, written, data.length - written, start + written);
          if (!bytesWritten) throw new HttpError(500, 'film_write', 'Не удалось сохранить часть фильма');
          written += bytesWritten;
        }
      } finally {
        await fh.close();
      }
      const received = end + 1;
      const ready = received >= row.size;
      await ctx.db.query('update cinema_films set received = $1, ready = $2 where id = $3', [
        received,
        ready,
        id,
      ]);
      return { ok: true, received, ready };
    },
  );

  app.get<{ Params: { id: string } }>('/api/cinema/films/:id/play', auth, async (req) => {
    const id = req.params.id;
    if (!isUuid(id)) throw new HttpError(404, 'film_gone', 'Фильм не найден');
    const rows = await ctx.db.query<{ pair_id: string; ready: boolean }>(
      'select pair_id, ready from cinema_films where id = $1',
      [id],
    );
    const row = rows[0];
    if (!row || !filmVisible(row.pair_id, req.session.pairId) || !row.ready) {
      throw new HttpError(404, 'film_gone', 'Фильм не найден');
    }
    const ticket = signCinemaStreamToken(id, req.session.pairId);
    return { src: `/api/cinema/films/${id}/stream?ticket=${ticket}` };
  });

  app.get<{ Params: { id: string }; Querystring: { ticket?: string; t?: string } }>(
    '/api/cinema/films/:id/stream',
    async (req, reply) => {
    const id = req.params.id;
    if (!isUuid(id)) throw new HttpError(404, 'film_gone', 'Фильм не найден');
    const pairId = await pairIdForFilmStream(req, id);
    if (!pairId) throw new HttpError(401, 'auth', 'Нужен вход');
    const rows = await ctx.db.query<{ pair_id: string; mime: string; size: number; ready: boolean }>(
      'select pair_id, mime, size, ready from cinema_films where id = $1',
      [id],
    );
    const row = rows[0];
    if (!row || !filmVisible(row.pair_id, pairId) || !row.ready) {
      throw new HttpError(404, 'film_gone', 'Фильм не найден');
    }
    const file = cinemaFilmPath(id);
    try {
      await fs.access(file);
    } catch {
      throw new HttpError(404, 'film_gone', 'Фильм не найден');
    }
    const size = row.size;
    const range = parseRange(req.headers.range, size);
    reply.header('Accept-Ranges', 'bytes');
    reply.header('Cache-Control', 'private, no-store');
    reply.type(row.mime || 'video/mp4');
    if (!range && req.headers.range?.startsWith('bytes=')) {
      return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    }
    if (!range) {
      return reply.header('Content-Length', size).send(createReadStream(file));
    }
    const len = range.end - range.start + 1;
    reply.code(206);
    reply.header('Content-Length', len);
    reply.header('Content-Range', `bytes ${range.start}-${range.end}/${size}`);
    return reply.send(createReadStream(file, { start: range.start, end: range.end }));
  },
  );

  app.delete<{ Params: { id: string } }>('/api/cinema/films/:id', auth, async (req) => {
    const id = req.params.id;
    if (!isUuid(id)) throw new HttpError(404, 'film_gone', 'Фильм не найден');
    const rows = await ctx.db.query<{ id: string }>(
      'delete from cinema_films where id = $1 and pair_id = $2 returning id',
      [id, req.session.pairId],
    );
    if (!rows.length) throw new HttpError(404, 'film_gone', 'Фильм не найден');
    await removeCinemaFilmFiles([id]);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/api/cinema/films/:id/meta', auth, async (req) => {
    const id = req.params.id;
    if (!isUuid(id)) throw new HttpError(404, 'film_gone', 'Фильм не найден');
    const rows = await ctx.db.query<{ pair_id: string; name: string; mime: string; size: number; received: number; ready: boolean }>(
      'select pair_id, name, mime, size, received, ready from cinema_films where id = $1',
      [id],
    );
    const row = rows[0];
    if (!row || !filmVisible(row.pair_id, req.session.pairId)) throw new HttpError(404, 'film_gone', 'Фильм не найден');
    return { id, name: row.name, mime: row.mime, size: row.size, received: row.received, ready: row.ready, own: row.pair_id === req.session.pairId };
  });
}
