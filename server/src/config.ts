import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const production = env.NODE_ENV === 'production';

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  production,
  port: Number(env.PORT ?? 3000),
  host: env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
  /** Пусто — встроенный PostgreSQL (PGlite) в dataDir. */
  databaseUrl: env.DATABASE_URL ?? '',
  dataDir: env.DATA_DIR ?? path.join(serverRoot, 'data'),
  /** Адрес сайта, например https://our.example.com. Нужен в production. */
  publicOrigin: (env.PUBLIC_ORIGIN ?? '').replace(/\/$/, ''),
  webDist: env.WEB_DIST ?? path.join(serverRoot, '..', 'web', 'dist'),
  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY ?? '',
    privateKey: env.VAPID_PRIVATE_KEY ?? '',
    subject: env.VAPID_SUBJECT ?? 'mailto:admin@example.com',
  },
  stunUrls: list(env.STUN_URLS ?? 'stun:stun.l.google.com:19302'),
  turnUrls: list(env.TURN_URLS),
  turnSecret: env.TURN_SECRET ?? '',
  logLevel: env.LOG_LEVEL ?? (production ? 'info' : 'warn'),
  /** Временно: любой вошедший видит и смотрит все загруженные фильмы. Потом выключить. */
  cinemaShareAllFilms: env.CINEMA_SHARE_ALL_FILMS ? env.CINEMA_SHARE_ALL_FILMS !== '0' : true,
};

export const limits = {
  inviteTtlMs: 15 * 60_000,
  inviteAttempts: 5,
  linkTtlMs: 15 * 60_000,
  turnTtlSec: 300,
  /** Шифр файла: до 20 МБ содержимого плюс служебные байты шифрования. */
  mediaBytes: 20 * 1024 * 1024 + 1024,
  /** Свой фильм в кино: до 8 ГБ, кусками по 4 МБ. */
  cinemaFilmBytes: 8 * 1024 * 1024 * 1024,
  cinemaFilmChunkBytes: 4 * 1024 * 1024,
  messageBodyChars: 24_000,
  wsPayloadBytes: 256 * 1024,
  ringMs: 45_000,
  callGraceMs: 25_000,
  heartPushGapMs: 30_000,
};
