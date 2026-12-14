// Всё шифрование делает браузер через WebCrypto: AES-256-GCM, HKDF-SHA-256, X25519.
// Своих алгоритмов здесь нет.
import { type Bytes, fromB64, fromB64Url, toB64, toB64Url } from './b64.ts';

const subtle = crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();

export function randomBytes(n: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(n));
}

// ——— Ключ пары ———

export const newPairKeyBytes = (): Bytes => randomBytes(32);

/** Ключ можно выгрузить: это нужно, чтобы передать его новому телефону в закрытом конверте. */
export function importPairKey(raw: Bytes): Promise<CryptoKey> {
  return subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);
}

export async function exportPairKey(key: CryptoKey): Promise<Bytes> {
  return new Uint8Array(await subtle.exportKey('raw', key));
}

async function hkdf(secret: Bytes, info: string, salt: Bytes = new Uint8Array(32)): Promise<Bytes> {
  const base = await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) }, base, 256);
  return new Uint8Array(bits);
}

/**
 * Серверу уходит не ключ, а производное от него значение. Сервер хранит его SHA-256.
 * Получить из него ключ сообщений нельзя.
 */
export async function authSecretOf(raw: Bytes): Promise<string> {
  return toB64Url(await hkdf(raw, 'our/auth/v1'));
}

/** Код пары для сверки: 12 цифр из первых бит SHA-256 от ключа. */
export async function pairCodeOf(raw: Bytes): Promise<string> {
  const h = new Uint8Array(await subtle.digest('SHA-256', raw));
  let n = 0n;
  for (let i = 0; i < 5; i++) n = (n << 8n) | BigInt(h[i]!);
  return (n % 10n ** 12n).toString().padStart(12, '0');
}

export const groupDigits = (code: string, size = 4): string =>
  code.replace(new RegExp(`(.{${size}})(?=.)`, 'g'), '$1 ');

// ——— Ключ восстановления: те же 32 байта, записанные буквами и цифрами ———

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function formatRecoveryKey(raw: Bytes): string {
  let bits = 0n;
  for (const b of raw) bits = (bits << 8n) | BigInt(b);
  bits <<= 4n; // 256 бит дополняем до 260, это 52 символа
  let out = '';
  for (let i = 51; i >= 0; i--) out += B32[Number((bits >> BigInt(i * 5)) & 31n)];
  return out.match(/.{4}/g)!.join(' ');
}

export function parseRecoveryKey(text: string): Bytes | null {
  const s = text
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  if (s.length !== 52) return null;
  let bits = 0n;
  for (const ch of s) {
    const v = B32.indexOf(ch);
    if (v < 0) return null;
    bits = (bits << 5n) | BigInt(v);
  }
  if ((bits & 15n) !== 0n) return null;
  bits >>= 4n;
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(bits & 255n);
    bits >>= 8n;
  }
  return out;
}

// ——— Ссылка-приглашение: ключ стоит после #, эту часть браузер на сервер не отправляет ———

export const inviteLink = (origin: string, raw: Bytes): string => `${origin}/join#k=${toB64Url(raw)}`;

export function keyFromInvite(text: string): Bytes | null {
  const m = /k=([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/.exec(text);
  if (!m) return null;
  try {
    const raw = fromB64Url(m[1]!);
    return raw.length === 32 ? raw : null;
  } catch {
    return null;
  }
}

// ——— AES-256-GCM ———

export async function seal(key: CryptoKey, plain: Bytes, aad: string): Promise<{ iv: Bytes; ct: Bytes }> {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(aad), tagLength: 128 }, key, plain);
  return { iv, ct: new Uint8Array(ct) };
}

export async function open(key: CryptoKey, iv: Bytes, ct: BufferSource, aad: string): Promise<Bytes> {
  const plain = await subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode(aad), tagLength: 128 },
    key,
    ct,
  );
  return new Uint8Array(plain);
}

export async function sealJson(key: CryptoKey, value: unknown, aad: string): Promise<{ iv: string; body: string }> {
  const { iv, ct } = await seal(key, te.encode(JSON.stringify(value)), aad);
  return { iv: toB64(iv), body: toB64(ct) };
}

export async function openJson<T>(key: CryptoKey, iv: string, body: string, aad: string): Promise<T> {
  return JSON.parse(td.decode(await open(key, fromB64(iv), fromB64(body), aad))) as T;
}

/** Закрытый блок для сигнала звонка и комнаты кино: "iv.шифр". */
export async function sealBlob(key: CryptoKey, value: unknown, aad: string): Promise<string> {
  const { iv, ct } = await seal(key, te.encode(JSON.stringify(value)), aad);
  return `${toB64Url(iv)}.${toB64Url(ct)}`;
}

export async function openBlob<T>(key: CryptoKey, blob: string, aad: string): Promise<T> {
  const [iv, ct] = blob.split('.');
  if (!iv || !ct) throw new Error('bad blob');
  return JSON.parse(td.decode(await open(key, fromB64Url(iv), fromB64Url(ct), aad))) as T;
}

// Дополнительные данные шифра. Подменённое или переставленное сообщение не расшифруется.
export const msgAad = (pairId: string, senderId: string, id: string, kind: string, clientTs: number): string =>
  `our/msg/v1|${pairId}|${senderId}|${id}|${kind}|${clientTs}`;
export const mediaAad = (pairId: string, mediaId: string): string => `our/media/v1|${pairId}|${mediaId}`;
export const callAad = (pairId: string, callId: string): string => `our/call/v1|${pairId}|${callId}`;
export const cinemaAad = (pairId: string): string => `our/cinema/v1|${pairId}`;

// ——— Ключ телефона и конверт для нового телефона (X25519 + AES-256-GCM) ———

export async function newDeviceKey(): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const pair = (await subtle.generateKey({ name: 'X25519' }, false, ['deriveBits'])) as CryptoKeyPair;
  const pub = await subtle.exportKey('raw', pair.publicKey);
  return { privateKey: pair.privateKey, publicKey: toB64Url(pub) };
}

async function wrapKey(priv: CryptoKey, peerPublic: string, requestId: string): Promise<CryptoKey> {
  const peer = await subtle.importKey('raw', fromB64Url(peerPublic), { name: 'X25519' }, false, []);
  const shared = new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: peer }, priv, 256));
  const raw = await hkdf(shared, 'our/wrap/v1', te.encode(requestId));
  return subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

const wrapAad = (requestId: string, userId: string): string => `our/wrap/v1|${requestId}|${userId}`;

export interface Envelope {
  ephPub: string;
  iv: string;
  ct: string;
}

/** Телефон в паре заворачивает ключ пары на публичный ключ нового телефона. */
export async function wrapPairKey(
  pairKeyRaw: Bytes,
  devicePublic: string,
  requestId: string,
  userId: string,
): Promise<Envelope> {
  const eph = await newDeviceKey();
  const key = await wrapKey(eph.privateKey, devicePublic, requestId);
  const { iv, ct } = await seal(key, pairKeyRaw, wrapAad(requestId, userId));
  return { ephPub: eph.publicKey, iv: toB64Url(iv), ct: toB64Url(ct) };
}

export async function unwrapPairKey(
  devicePrivate: CryptoKey,
  env: Envelope,
  requestId: string,
  userId: string,
): Promise<Bytes> {
  const key = await wrapKey(devicePrivate, env.ephPub, requestId);
  return open(key, fromB64Url(env.iv), fromB64Url(env.ct), wrapAad(requestId, userId));
}

/** Шесть цифр от публичного ключа нового телефона. Их сверяют на двух экранах перед «Это я». */
export async function checkDigits(devicePublic: string): Promise<string> {
  const h = new Uint8Array(await subtle.digest('SHA-256', fromB64Url(devicePublic)));
  const n = (h[0]! << 16) | (h[1]! << 8) | h[2]!;
  return (n % 1_000_000).toString().padStart(6, '0');
}
