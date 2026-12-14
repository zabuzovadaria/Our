import type { WebSocket } from 'ws';
import type { ServerEvent } from '../../shared/types.ts';

export interface Client {
  ws: WebSocket;
  userId: string;
  pairId: string;
  deviceId: string;
  name: string;
  /** Приложение на экране, а не свёрнуто. */
  visible: boolean;
  alive: boolean;
}

const byUser = new Map<string, Set<Client>>();

export function addClient(c: Client): void {
  let set = byUser.get(c.userId);
  if (!set) byUser.set(c.userId, (set = new Set()));
  set.add(c);
}

export function removeClient(c: Client): void {
  const set = byUser.get(c.userId);
  if (!set) return;
  set.delete(c);
  if (set.size === 0) byUser.delete(c.userId);
}

export function clientsOf(userId: string): Client[] {
  return [...(byUser.get(userId) ?? [])];
}

export const isOnline = (userId: string): boolean => (byUser.get(userId)?.size ?? 0) > 0;

export const hasVisible = (userId: string): boolean => clientsOf(userId).some((c) => c.visible);

export const deviceOnline = (userId: string, deviceId: string): boolean =>
  clientsOf(userId).some((c) => c.deviceId === deviceId);

export function send(c: Client, ev: ServerEvent): void {
  if (c.ws.readyState === 1) c.ws.send(JSON.stringify(ev));
}

export function sendToUser(userId: string, ev: ServerEvent, exceptDevice?: string): void {
  for (const c of clientsOf(userId)) if (c.deviceId !== exceptDevice) send(c, ev);
}

export function sendToDevice(userId: string, deviceId: string, ev: ServerEvent): void {
  for (const c of clientsOf(userId)) if (c.deviceId === deviceId) send(c, ev);
}

/** Закрыть сокеты пользователя: все или только выбранных устройств. */
export function kick(userId: string, ev: ServerEvent, onlyDevices?: string[]): void {
  for (const c of clientsOf(userId)) {
    if (onlyDevices && !onlyDevices.includes(c.deviceId)) continue;
    send(c, ev);
    c.ws.close(4001, 'revoked');
  }
}

export function allClients(): Client[] {
  return [...byUser.values()].flatMap((s) => [...s]);
}
