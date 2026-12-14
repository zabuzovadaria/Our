// Вход, ключ пары и всё, что связано с парой и телефонами.
import type { DeviceInfo, LinkRequestInfo, MeResponse, PublicUser, Settings, Theme } from '../../../shared/types.ts';
import { ApiError, api } from '../lib/api.ts';
import type { Bytes } from '../lib/b64.ts';
import {
  type Envelope,
  authSecretOf,
  exportPairKey,
  importPairKey,
  inviteLink,
  keyFromInvite,
  newDeviceKey,
  pairCodeOf,
  unwrapPairKey,
  wrapPairKey,
} from '../lib/crypto.ts';
import { kv, wipeAll } from '../lib/idb.ts';
import { socket } from '../lib/socket.ts';
import { app, resetApp, setApp } from './store.ts';

let pairKey: CryptoKey | null = null;

export function getKey(): CryptoKey {
  if (!pairKey) throw new Error('Ключ пары не загружен');
  return pairKey;
}

export const pairId = (): string => app().pair!.id;
export const myId = (): string => app().me!.id;

// ——— Тема ———

const THEME_KEY = 'our.theme';

export function applyTheme(theme: Theme): void {
  localStorage.setItem(THEME_KEY, theme);
  const dark =
    theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#161922' : '#ffffff');
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  applyTheme((localStorage.getItem(THEME_KEY) as Theme | null) ?? 'dark');
});

// ——— Приглашение из ссылки ———

/** Ключ из части ссылки после #. На сервер она не уходит, а из адресной строки мы её сразу убираем. */
let inviteKey: Bytes | null = null;

export function takeInviteFromUrl(): void {
  const key = keyFromInvite(location.hash);
  if (key) inviteKey = key;
  if (location.hash || location.pathname === '/join') {
    history.replaceState(null, '', key ? '/join' : location.pathname + location.search);
  }
}

export const pendingInviteKey = (): Bytes | null => inviteKey;
export const isJoinUrl = (): boolean => location.pathname === '/join';

// ——— Запуск ———

const ME_CACHE = 'our.me';
const VERIFIED = 'our.verified';
const INVITE_CACHE = 'our.invite';

type Hook = () => void;
const enterHooks: Hook[] = [];
const resetHooks: Hook[] = [];
export const onEnter = (fn: Hook): void => void enterHooks.push(fn);
export const onReset = (fn: Hook): void => void resetHooks.push(fn);

function enter(me: MeResponse, pairCode: string): void {
  localStorage.setItem(ME_CACHE, JSON.stringify(me));
  applyTheme(me.settings.theme);
  // Вход выполнен: адрес приглашения больше не нужен, иначе после выхода откроется экран «по приглашению».
  if (location.pathname !== '/') history.replaceState(null, '', '/');
  const verified = localStorage.getItem(VERIFIED) === me.pair.id;
  setApp({
    me: me.me,
    partner: me.partner,
    partnerOnline: me.partner?.online ?? false,
    pair: me.pair,
    settings: me.settings,
    deviceId: me.deviceId,
    vapidPublicKey: me.vapidPublicKey,
    pairCode,
    startNotice: null,
    phase: !me.partner ? 'invite' : verified ? 'ready' : 'verify',
  });
  socket.start();
  for (const fn of enterHooks) fn();
}

/** Стереть всё с этого телефона: ключ, кэш переписки, записи. */
export async function resetLocal(notice: string | null = null): Promise<void> {
  socket.stop();
  pairKey = null;
  for (const fn of resetHooks) fn();
  await wipeAll().catch(() => {});
  localStorage.removeItem(ME_CACHE);
  localStorage.removeItem(VERIFIED);
  sessionStorage.removeItem(INVITE_CACHE);
  resetApp(notice);
}

export async function boot(): Promise<void> {
  applyTheme((localStorage.getItem(THEME_KEY) as Theme | null) ?? 'dark');
  takeInviteFromUrl();
  const stored = await kv.get<CryptoKey>('pairKey').catch(() => undefined);
  const code = (await kv.get<string>('pairCode').catch(() => undefined)) ?? '';

  try {
    const me = await api<MeResponse>('GET', '/api/me');
    if (!stored) {
      // Сессия есть, а ключа на телефоне нет (например, браузер очистил хранилище).
      await api('POST', '/api/auth/logout').catch(() => {});
      await resetLocal('Ключ на этом телефоне не нашёлся. Войдите по ключу восстановления или через второй телефон.');
      return;
    }
    pairKey = stored;
    enter(me, code);
  } catch (e) {
    if (e instanceof ApiError && e.offline && stored) {
      // Без сети открываем последнее, что было на экране.
      const cached = localStorage.getItem(ME_CACHE);
      if (cached) {
        pairKey = stored;
        enter(JSON.parse(cached) as MeResponse, code);
        return;
      }
    }
    if (e instanceof ApiError && e.status === 401 && stored) {
      await resetLocal('Вход на этом телефоне завершён.');
      return;
    }
    resetApp(e instanceof ApiError && e.offline ? 'Нет сети. Проверьте подключение и откройте приложение снова.' : null);
  }
}

export async function refreshMe(): Promise<void> {
  const me = await api<MeResponse>('GET', '/api/me');
  enter(me, app().pairCode || ((await kv.get<string>('pairCode')) ?? ''));
}

// Сокет не открылся: проверяем, не отозвана ли сессия.
socket.onRefused = () => {
  if (!pairKey) return;
  api('GET', '/api/me').catch((e) => {
    if (e instanceof ApiError && e.status === 401) void resetLocal('Вход на этом телефоне завершён.');
  });
};

async function storeKey(raw: Bytes, devicePrivate: CryptoKey): Promise<string> {
  pairKey = await importPairKey(raw);
  const code = await pairCodeOf(raw);
  await kv.set('pairKey', pairKey);
  await kv.set('pairCode', code);
  await kv.set('deviceKey', devicePrivate);
  return code;
}

// ——— Создать пару и войти в неё ———

export interface Invite {
  code: string;
  expiresAt: number;
}

export function cachedInvite(): Invite | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(INVITE_CACHE) ?? 'null') as Invite | null;
    return v && v.expiresAt > Date.now() ? v : null;
  } catch {
    return null;
  }
}

/** Вызывается после «Я сохранил»: до этого пары на сервере нет. */
export async function createPair(name: string, raw: Bytes): Promise<void> {
  const dev = await newDeviceKey();
  const res = await api<{ invite: Invite }>('POST', '/api/pair/create', {
    name,
    authSecret: await authSecretOf(raw),
    pairCode: await pairCodeOf(raw),
    publicKey: dev.publicKey,
  });
  await storeKey(raw, dev.privateKey);
  sessionStorage.setItem(INVITE_CACHE, JSON.stringify(res.invite));
  await refreshMe();
}

export async function newInviteCode(): Promise<Invite> {
  const res = await api<{ invite: Invite }>('POST', '/api/pair/invite');
  sessionStorage.setItem(INVITE_CACHE, JSON.stringify(res.invite));
  return res.invite;
}

export async function inviteLinkText(): Promise<string> {
  return inviteLink(location.origin, await exportPairKey(getKey()));
}

export async function joinPair(name: string, code: string, raw: Bytes): Promise<void> {
  const dev = await newDeviceKey();
  await api('POST', '/api/pair/join', {
    name,
    code,
    authSecret: await authSecretOf(raw),
    publicKey: dev.publicKey,
  });
  inviteKey = null;
  await storeKey(raw, dev.privateKey);
  await refreshMe();
}

export function confirmVerified(): void {
  localStorage.setItem(VERIFIED, pairId());
  setApp({ phase: 'ready' });
  for (const fn of enterHooks) fn();
}

// ——— Вход с нового телефона ———

/** Ключ у пары общий, поэтому сначала узнаём, кто в ней, и человек выбирает себя. */
export async function recoverLookup(raw: Bytes): Promise<{ id: string; name: string }[]> {
  const res = await api<{ users: { id: string; name: string }[] }>('POST', '/api/auth/recover', {
    authSecret: await authSecretOf(raw),
    publicKey: (await newDeviceKey()).publicKey,
  });
  return res.users;
}

export async function recoverLogin(raw: Bytes, userId: string): Promise<void> {
  const dev = await newDeviceKey();
  await api('POST', '/api/auth/recover', { authSecret: await authSecretOf(raw), publicKey: dev.publicKey, userId });
  await finishLogin(raw, dev.privateKey);
}

async function finishLogin(raw: Bytes, devicePrivate: CryptoKey): Promise<void> {
  await storeKey(raw, devicePrivate);
  const me = await api<MeResponse>('GET', '/api/me');
  // Ключ пришёл из сохранённой записи или от телефона в паре: сверка уже была.
  localStorage.setItem(VERIFIED, me.pair.id);
  await refreshMe();
}

export interface LinkSession {
  id: string;
  token: string;
  expiresAt: number;
  publicKey: string;
  privateKey: CryptoKey;
}

export async function linkStart(pairCode: string): Promise<LinkSession> {
  const dev = await newDeviceKey();
  const res = await api<{ id: string; token: string; expiresAt: number }>('POST', '/api/link/request', {
    pairCode,
    publicKey: dev.publicKey,
  });
  return { ...res, publicKey: dev.publicKey, privateKey: dev.privateKey };
}

/** Спрашивает сервер, ответил ли второй телефон. true — вход выполнен. */
export async function linkPoll(s: LinkSession): Promise<'pending' | 'rejected' | 'done'> {
  const headers = { 'X-Link-Token': s.token };
  const st = await api<{ status: string; userId?: string } & Partial<Envelope>>(
    'GET',
    `/api/link/${s.id}`,
    undefined,
    headers,
  );
  if (st.status === 'rejected') return 'rejected';
  if (st.status !== 'approved' || !st.userId || !st.ephPub || !st.iv || !st.ct) return 'pending';
  // Конверт раскрывается только ключом этого телефона. Сервер его прочитать не может.
  const raw = await unwrapPairKey(s.privateKey, { ephPub: st.ephPub, iv: st.iv, ct: st.ct }, s.id, st.userId);
  await api('POST', `/api/link/${s.id}/complete`, { authSecret: await authSecretOf(raw) }, headers);
  await finishLogin(raw, s.privateKey);
  return 'done';
}

/** «Это я»: заворачиваем ключ пары на ключ нового телефона. */
export async function approveLink(req: LinkRequestInfo, userId: string): Promise<void> {
  const env = await wrapPairKey(await exportPairKey(getKey()), req.publicKey, req.id, userId);
  await api('POST', `/api/link/${req.id}/approve`, { userId, ...env });
  setApp({ links: app().links.filter((l) => l.id !== req.id) });
}

export async function rejectLink(id: string): Promise<void> {
  await api('POST', `/api/link/${id}/reject`);
  setApp({ links: app().links.filter((l) => l.id !== id) });
}

// ——— Профиль, настройки, телефоны ———

export async function updateProfile(patch: { name?: string; avatar?: string | null }): Promise<void> {
  const res = await api<{ user: PublicUser }>('PATCH', '/api/profile', patch);
  setApp({ me: res.user });
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  const before = app().settings;
  // Переключатель отвечает сразу, а при ошибке возвращается назад.
  setApp({ settings: { ...before, ...patch } });
  if (patch.theme) applyTheme(patch.theme);
  try {
    const res = await api<{ settings: Settings }>('PATCH', '/api/settings', patch);
    setApp({ settings: res.settings });
  } catch (e) {
    setApp({ settings: before });
    if (patch.theme) applyTheme(before.theme);
    throw e;
  }
}

export async function listDevices(): Promise<DeviceInfo[]> {
  return (await api<{ devices: DeviceInfo[] }>('GET', '/api/devices')).devices;
}

export async function logoutOthers(): Promise<number> {
  return (await api<{ removed: number }>('POST', '/api/auth/logout-others')).removed;
}

export async function logout(): Promise<void> {
  await api('POST', '/api/auth/logout');
  await resetLocal();
}

export async function dissolvePair(): Promise<void> {
  await api('POST', '/api/pair/dissolve');
  await resetLocal('Пара разорвана. Переписка и записи удалены с сервера.');
}

export async function clearHistory(): Promise<void> {
  await api('POST', '/api/messages/clear');
}
