import type { CinemaRoom } from '../../shared/types.ts';
import type { Session } from './auth.ts';
import * as hub from './hub.ts';
import { systemMessage } from './messages.ts';
import { partnerOf } from './pairs.ts';
import { pushTo } from './push.ts';
import { HttpError, isBlob, now } from './util.ts';

interface Room {
  pairId: string;
  /** Ссылка и состояние плеера одним закрытым блоком. Сервер его не читает. */
  blob: string;
  setBy: string;
  members: Set<string>;
  announced: boolean;
  away: Map<string, NodeJS.Timeout>;
}

/** Комната кино живёт в памяти и в базу не пишется. */
const rooms = new Map<string, Room>();
const AWAY_MS = 90_000;

const publicRoom = (r: Room): CinemaRoom => ({ blob: r.blob, setBy: r.setBy, members: [...r.members] });

export function roomFor(pairId: string): CinemaRoom | null {
  const r = rooms.get(pairId);
  return r ? publicRoom(r) : null;
}

function drop(room: Room): void {
  for (const t of room.away.values()) clearTimeout(t);
  rooms.delete(room.pairId);
}

function requireBlob(blob: unknown): string {
  if (!isBlob(blob, 8000)) throw new HttpError(400, 'bad_cinema', 'Не удалось открыть кино');
  return blob;
}

export async function setLink(s: Session, rawBlob: unknown): Promise<void> {
  const blob = requireBlob(rawBlob);
  const partner = await partnerOf(s.pairId, s.userId);
  if (!partner) throw new HttpError(409, 'no_partner', 'Второй человек ещё не вошёл');
  const old = rooms.get(s.pairId);
  if (old) drop(old);
  const room: Room = {
    pairId: s.pairId,
    blob,
    setBy: s.userId,
    members: new Set([s.userId]),
    announced: false,
    away: new Map(),
  };
  rooms.set(s.pairId, room);
  const ev = { t: 'cinema:invite', room: publicRoom(room), serverTime: now() } as const;
  hub.sendToUser(partner, ev);
  hub.sendToUser(s.userId, ev, s.deviceId);
  if (!hub.hasVisible(partner)) {
    void pushTo(partner, 'cinema', {
      title: s.name,
      body: 'Зовёт смотреть',
      tag: 'cinema',
      url: '/?go=cinema',
      renotify: true,
    });
  }
}

export async function accept(s: Session): Promise<CinemaRoom> {
  const room = rooms.get(s.pairId);
  if (!room) throw new HttpError(409, 'cinema_gone', 'Кино уже закрыто');
  room.members.add(s.userId);
  const partner = await partnerOf(s.pairId, s.userId);
  if (partner) hub.sendToUser(partner, { t: 'cinema:accepted', user: s.userId });
  if (!room.announced && room.members.size > 1) {
    room.announced = true;
    await systemMessage(s.pairId, { type: 'cinema_started' });
  }
  return publicRoom(room);
}

export async function decline(s: Session): Promise<void> {
  const room = rooms.get(s.pairId);
  if (!room) return;
  const partner = await partnerOf(s.pairId, s.userId);
  if (partner) hub.sendToUser(partner, { t: 'cinema:declined', user: s.userId });
}

export async function relay(s: Session, kind: 'state' | 'countdown', rawBlob: unknown): Promise<void> {
  const room = rooms.get(s.pairId);
  if (!room || !room.members.has(s.userId)) return;
  const blob = requireBlob(rawBlob);
  if (kind === 'state') room.blob = blob;
  const ev = { t: `cinema:${kind}`, blob, serverTime: now() } as const;
  const partner = await partnerOf(s.pairId, s.userId);
  if (partner) hub.sendToUser(partner, ev);
  hub.sendToUser(s.userId, ev, s.deviceId);
}

async function removeMember(room: Room, userId: string, close: boolean): Promise<void> {
  if (rooms.get(room.pairId) !== room) return;
  room.members.delete(userId);
  const partner = await partnerOf(room.pairId, userId);
  if (close || room.members.size === 0) {
    drop(room);
    hub.sendToUser(userId, { t: 'cinema:closed' });
    if (partner) hub.sendToUser(partner, { t: 'cinema:closed' });
    return;
  }
  if (partner) hub.sendToUser(partner, { t: 'cinema:left', user: userId });
}

export async function leave(s: Session, close: unknown): Promise<void> {
  const room = rooms.get(s.pairId);
  if (!room) return;
  await removeMember(room, s.userId, close === true);
}

/** Телефон пропал из сети: ждём полторы минуты, прежде чем считать, что человек вышел из комнаты. */
export function onUserOffline(userId: string, pairId: string): void {
  const room = rooms.get(pairId);
  if (!room || !room.members.has(userId) || room.away.has(userId)) return;
  room.away.set(
    userId,
    setTimeout(() => {
      room.away.delete(userId);
      if (!hub.isOnline(userId)) void removeMember(room, userId, false);
    }, AWAY_MS),
  );
}

export function onUserOnline(userId: string, pairId: string): void {
  const room = rooms.get(pairId);
  const t = room?.away.get(userId);
  if (room && t) {
    clearTimeout(t);
    room.away.delete(userId);
  }
}

export function closeForPair(pairId: string): void {
  const room = rooms.get(pairId);
  if (room) drop(room);
}
