import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

export const now = (): number => Date.now();
export const uuid = (): string => randomUUID();
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

/** Без 0/O и 1/I, чтобы код можно было продиктовать. */
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function inviteCode(): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  return out;
}

export function normalizeInviteCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
export const B64URL_RE = /^[A-Za-z0-9_-]+$/;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/** Зашифрованный блок для сигналов звонка и кино: "iv.шифр" в base64url. */
export function isBlob(v: unknown, maxChars = 120_000): v is string {
  return typeof v === 'string' && v.length <= maxChars && /^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/.test(v);
}
