import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.ts';
import { ctx } from './ctx.ts';
import type { Q } from './db.ts';
import { HttpError, now, randomToken, sha256, uuid } from './util.ts';

export interface Session {
  deviceId: string;
  userId: string;
  pairId: string;
  name: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    session: Session;
  }
}

/** Префикс __Host- браузер принимает только по HTTPS, поэтому в разработке имя другое. */
export const COOKIE = config.production ? '__Host-our' : 'our_dev';
const COOKIE_MAX_AGE = 400 * 24 * 3600;

export async function createDevice(
  q: Q,
  userId: string,
  publicKey: string,
  label: string,
): Promise<{ deviceId: string; token: string }> {
  const token = randomToken();
  const deviceId = uuid();
  await q.query(
    `insert into devices (id, user_id, public_key, session_hash, label, created_at, last_seen)
     values ($1, $2, $3, $4, $5, $6, $6)`,
    [deviceId, userId, publicKey, sha256(token), label.slice(0, 80), now()],
  );
  return { deviceId, token };
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(COOKIE, token, {
    path: '/',
    httpOnly: true,
    secure: config.production,
    sameSite: 'lax',
    maxAge: COOKIE_MAX_AGE,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(COOKIE, { path: '/', httpOnly: true, secure: config.production, sameSite: 'lax' });
}

export async function sessionFromToken(token: string | undefined): Promise<Session | null> {
  if (!token || token.length > 128) return null;
  const rows = await ctx.db.query<{
    device_id: string;
    last_seen: number;
    user_id: string;
    pair_id: string;
    name: string;
  }>(
    `select d.id as device_id, d.last_seen, u.id as user_id, u.pair_id, u.name
       from devices d join users u on u.id = d.user_id
      where d.session_hash = $1`,
    [sha256(token)],
  );
  const r = rows[0];
  if (!r) return null;
  if (now() - r.last_seen > 5 * 60_000) {
    ctx.db.query('update devices set last_seen = $1 where id = $2', [now(), r.device_id]).catch(() => {});
  }
  return { deviceId: r.device_id, userId: r.user_id, pairId: r.pair_id, name: r.name };
}

export function tokenOf(req: FastifyRequest): string | undefined {
  const cookie = req.cookies[COOKIE];
  if (cookie) return cookie;
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim();
  const session = req.headers['x-session'];
  return typeof session === 'string' && session ? session : undefined;
}

export async function requireAuth(req: FastifyRequest): Promise<void> {
  const s = await sessionFromToken(tokenOf(req));
  if (!s) throw new HttpError(401, 'auth', 'Нужен вход');
  req.session = s;
}

/** Запрос пришёл с нашей же страницы, а не с чужого сайта. */
export function originAllowed(req: FastifyRequest): boolean {
  // Нативное Android-приложение не страница сайта: у OkHttp нет Origin, зато есть свой клиентский заголовок.
  if (req.headers['x-our-client'] === 'android') return true;
  const origin = req.headers.origin;
  if (!origin) return !config.production;
  if (config.publicOrigin) return origin === config.publicOrigin;
  // Разработка: страницу отдаёт Vite и пересылает запрос сюда, адрес страницы приходит в X-Forwarded-Host.
  // В production сюда не доходим: без PUBLIC_ORIGIN сервер не запускается.
  const forwarded = req.headers['x-forwarded-host'];
  const host = (Array.isArray(forwarded) ? forwarded[0] : forwarded) ?? req.headers.host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function deviceLabel(ua: string | undefined): string {
  if (!ua) return 'Телефон';
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Macintosh/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Устройство';
  const browser = /YaBrowser/.test(ua)
    ? 'Яндекс Браузер'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /Firefox|FxiOS/.test(ua)
        ? 'Firefox'
        : /Chrome|CriOS/.test(ua)
          ? 'Chrome'
          : /Safari/.test(ua)
            ? 'Safari'
            : '';
  return browser ? `${device}, ${browser}` : device;
}
