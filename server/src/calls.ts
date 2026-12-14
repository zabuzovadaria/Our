import type { CallEndReason, CallState } from '../../shared/types.ts';
import type { Session } from './auth.ts';
import { limits } from './config.ts';
import { ctx } from './ctx.ts';
import * as hub from './hub.ts';
import { systemMessage } from './messages.ts';
import { partnerOf } from './pairs.ts';
import { pushTo } from './push.ts';
import { HttpError, isBlob, isUuid, now, uuid } from './util.ts';

interface Call {
  id: string;
  pairId: string;
  callerId: string;
  callerName: string;
  callerDevice: string;
  calleeId: string;
  calleeDevice: string | null;
  video: boolean;
  state: 'ringing' | 'active';
  startedAt: number | null;
  ringTimer: NodeJS.Timeout | null;
  grace: Map<string, NodeJS.Timeout>;
}

/** Один разговор на пару. Живёт в памяти: перезапуск сервера обрывает звонок. */
const calls = new Map<string, Call>();

function stateFor(call: Call, userId: string): CallState {
  return {
    callId: call.id,
    video: call.video,
    state: call.state,
    from: call.callerId,
    startedAt: call.startedAt,
    myDevice: userId === call.callerId ? call.callerDevice : call.calleeDevice,
  };
}

export function callStateFor(pairId: string, userId: string): CallState | null {
  const call = calls.get(pairId);
  return call ? stateFor(call, userId) : null;
}

function find(s: Session, callId: unknown): Call | null {
  const call = calls.get(s.pairId);
  return call && call.id === callId ? call : null;
}

async function finish(call: Call, reason: CallEndReason): Promise<void> {
  if (calls.get(call.pairId) !== call) return;
  calls.delete(call.pairId);
  if (call.ringTimer) clearTimeout(call.ringTimer);
  for (const t of call.grace.values()) clearTimeout(t);
  const ev = { t: 'call:ended', callId: call.id, reason } as const;
  hub.sendToUser(call.callerId, ev);
  hub.sendToUser(call.calleeId, ev);
  if (reason === 'dissolved') return;

  if (call.state === 'active' && call.startedAt) {
    const ended = now();
    await ctx.db.query(
      'insert into call_log (id, pair_id, video, started_at, ended_at) values ($1, $2, $3, $4, $5)',
      [uuid(), call.pairId, call.video, call.startedAt, ended],
    );
    await systemMessage(call.pairId, {
      type: 'call_ended',
      dur: Math.round((ended - call.startedAt) / 1000),
      video: call.video,
    });
    return;
  }
  await systemMessage(call.pairId, { type: 'call_missed', video: call.video, from: call.callerId });
  if ((reason === 'cancelled' || reason === 'no_answer' || reason === 'lost') && !hub.hasVisible(call.calleeId)) {
    void pushTo(call.calleeId, 'calls', {
      title: call.callerName,
      body: 'Пропущенный звонок',
      tag: 'call',
      url: '/?go=chat',
      renotify: true,
    });
  }
}

export async function invite(s: Session, callId: unknown, video: unknown): Promise<void> {
  if (!isUuid(callId)) throw new HttpError(400, 'bad_call', 'Звонок не начат');
  if (calls.has(s.pairId)) throw new HttpError(409, 'busy', 'Разговор уже идёт');
  const callee = await partnerOf(s.pairId, s.userId);
  if (!callee) throw new HttpError(409, 'no_partner', 'Второй человек ещё не вошёл');
  const call: Call = {
    id: callId,
    pairId: s.pairId,
    callerId: s.userId,
    callerName: s.name,
    callerDevice: s.deviceId,
    calleeId: callee,
    calleeDevice: null,
    video: video === true,
    state: 'ringing',
    startedAt: null,
    ringTimer: null,
    grace: new Map(),
  };
  call.ringTimer = setTimeout(() => void finish(call, 'no_answer'), limits.ringMs);
  calls.set(s.pairId, call);
  hub.sendToUser(callee, { t: 'call:incoming', call: stateFor(call, callee) });
  if (!hub.hasVisible(callee)) {
    void pushTo(callee, 'calls', {
      title: s.name,
      body: 'Зовёт',
      tag: 'call',
      url: '/?go=call',
      renotify: true,
      vibrate: [400, 200, 400, 200, 400],
    });
  }
}

export function accept(s: Session, callId: unknown): { startedAt: number } {
  const call = find(s, callId);
  if (!call || call.state !== 'ringing' || s.userId !== call.calleeId) {
    throw new HttpError(409, 'call_gone', 'Звонок уже завершён');
  }
  if (call.ringTimer) clearTimeout(call.ringTimer);
  call.ringTimer = null;
  call.state = 'active';
  call.calleeDevice = s.deviceId;
  call.startedAt = now();
  hub.sendToDevice(call.callerId, call.callerDevice, {
    t: 'call:accepted',
    callId: call.id,
    startedAt: call.startedAt,
    device: s.deviceId,
  });
  // На остальных телефонах того, кто ответил, входящий гаснет.
  hub.sendToUser(call.calleeId, { t: 'call:ended', callId: call.id, reason: 'elsewhere' }, s.deviceId);
  return { startedAt: call.startedAt };
}

export async function decline(s: Session, callId: unknown): Promise<void> {
  const call = find(s, callId);
  if (!call || call.state !== 'ringing' || s.userId !== call.calleeId) return;
  await finish(call, 'declined');
}

export async function hangup(s: Session, callId: unknown): Promise<void> {
  const call = find(s, callId);
  if (!call) return;
  if (call.state === 'ringing') {
    await finish(call, s.userId === call.callerId ? 'cancelled' : 'declined');
    return;
  }
  const mine = s.userId === call.callerId ? call.callerDevice : call.calleeDevice;
  if (mine !== s.deviceId) return;
  await finish(call, 'hangup');
}

/** Описание соединения — закрытый блок. Сервер только передаёт его второму телефону. */
export function signal(s: Session, callId: unknown, blob: unknown): void {
  const call = find(s, callId);
  if (!call || call.state !== 'active' || !isBlob(blob)) return;
  if (s.userId === call.callerId && s.deviceId === call.callerDevice && call.calleeDevice) {
    hub.sendToDevice(call.calleeId, call.calleeDevice, { t: 'call:signal', callId: call.id, blob });
  } else if (s.userId === call.calleeId && s.deviceId === call.calleeDevice) {
    hub.sendToDevice(call.callerId, call.callerDevice, { t: 'call:signal', callId: call.id, blob });
  }
}

/** Телефон вернулся после короткого обрыва сети. */
export function rejoin(s: Session, callId: unknown): boolean {
  const call = find(s, callId);
  if (!call) return false;
  const t = call.grace.get(s.deviceId);
  if (t) {
    clearTimeout(t);
    call.grace.delete(s.deviceId);
  }
  return s.deviceId === call.callerDevice || s.deviceId === call.calleeDevice;
}

export function onDeviceGone(userId: string, pairId: string, deviceId: string): void {
  const call = calls.get(pairId);
  if (!call) return;
  const participant = deviceId === call.callerDevice || deviceId === call.calleeDevice;
  if (!participant || hub.deviceOnline(userId, deviceId) || call.grace.has(deviceId)) return;
  call.grace.set(
    deviceId,
    setTimeout(() => void finish(call, 'lost'), limits.callGraceMs),
  );
}

export async function endForPair(pairId: string): Promise<void> {
  const call = calls.get(pairId);
  if (call) await finish(call, 'dissolved');
}
