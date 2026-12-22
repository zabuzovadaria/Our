import { createHmac } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { sessionFromToken, tokenOf } from './auth.ts';
import { config } from './config.ts';
import { now, safeEqual } from './util.ts';

const TTL_MS = 6 * 3600_000;

function key(): string {
  return config.turnSecret || 'our-cinema-stream-dev';
}

/** Подпись для <video src>: плеер не всегда шлёт cookies, Range — без fetch. */
export function signCinemaStreamToken(filmId: string, pairId: string): string {
  const exp = now() + TTL_MS;
  const body = `${filmId}|${pairId}|${exp}`;
  const sig = createHmac('sha256', key()).update(body).digest('base64url');
  return `${body}|${sig}`;
}

export function verifyCinemaStreamToken(token: string, filmId: string): string | null {
  const parts = token.split('|');
  if (parts.length !== 4) return null;
  const [fid, pairId, expStr, sig] = parts;
  if (fid !== filmId || !pairId) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < now()) return null;
  const body = `${fid}|${pairId}|${expStr}`;
  const expect = createHmac('sha256', key()).update(body).digest('base64url');
  if (!safeEqual(sig, expect)) return null;
  return pairId;
}

export async function pairIdForFilmStream(req: FastifyRequest, filmId: string): Promise<string | null> {
  const raw = req.query as { t?: string };
  if (typeof raw.t === 'string') {
    const pid = verifyCinemaStreamToken(raw.t, filmId);
    if (pid) return pid;
  }
  const s = await sessionFromToken(tokenOf(req));
  return s?.pairId ?? null;
}