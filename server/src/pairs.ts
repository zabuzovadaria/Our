import type { PublicUser, ServerEvent, Settings, Theme } from '../../shared/types.ts';
import { ctx } from './ctx.ts';
import * as hub from './hub.ts';

const members = new Map<string, string[]>();

export async function pairUsers(pairId: string): Promise<string[]> {
  const cached = members.get(pairId);
  if (cached) return cached;
  const rows = await ctx.db.query<{ id: string }>(
    'select id from users where pair_id = $1 order by created_at',
    [pairId],
  );
  const ids = rows.map((r) => r.id);
  members.set(pairId, ids);
  return ids;
}

export async function partnerOf(pairId: string, userId: string): Promise<string | null> {
  return (await pairUsers(pairId)).find((id) => id !== userId) ?? null;
}

export function forgetPair(pairId: string): void {
  members.delete(pairId);
}

export async function sendToPair(pairId: string, ev: ServerEvent): Promise<void> {
  for (const id of await pairUsers(pairId)) hub.sendToUser(id, ev);
}

export interface UserRow {
  id: string;
  name: string;
  avatar_media: string | null;
  last_seen: number | null;
}

export const toPublicUser = (r: UserRow): PublicUser => ({
  id: r.id,
  name: r.name,
  avatar: r.avatar_media,
  lastSeen: r.last_seen,
});

export async function publicUser(userId: string): Promise<PublicUser | null> {
  const rows = await ctx.db.query<UserRow>(
    'select id, name, avatar_media, last_seen from users where id = $1',
    [userId],
  );
  return rows[0] ? toPublicUser(rows[0]) : null;
}

export interface SettingsRow {
  notify_messages: boolean;
  notify_calls: boolean;
  notify_hearts: boolean;
  notify_cinema: boolean;
  vibration: boolean;
  heart_sound: boolean;
  theme: string;
  cinema_offer_call: boolean;
  cinema_volume: number;
}

export const toSettings = (r: SettingsRow): Settings => ({
  notifyMessages: r.notify_messages,
  notifyCalls: r.notify_calls,
  notifyHearts: r.notify_hearts,
  notifyCinema: r.notify_cinema,
  vibration: r.vibration,
  heartSound: r.heart_sound,
  theme: r.theme as Theme,
  cinemaOfferCall: r.cinema_offer_call,
  cinemaVolume: r.cinema_volume,
});

export async function settingsOf(userId: string): Promise<Settings> {
  const rows = await ctx.db.query<SettingsRow>('select * from settings where user_id = $1', [userId]);
  if (rows[0]) return toSettings(rows[0]);
  const created = await ctx.db.query<SettingsRow>(
    'insert into settings (user_id) values ($1) on conflict (user_id) do update set user_id = excluded.user_id returning *',
    [userId],
  );
  return toSettings(created[0]!);
}
