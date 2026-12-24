// Звонок один на один. Голос и видео идут напрямую между телефонами (WebRTC, DTLS-SRTP).
// Описание соединения уходит через сервер закрытым блоком на ключе пары.
import { create } from 'zustand';
import type { CallEndReason, CallState, HelloEvent, ServerEvent } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';
import { callAad, openBlob, sealBlob } from '../lib/crypto.ts';
import { startRinging, unlockAudio } from '../lib/feedback.ts';
import { notifyCall } from '../lib/notify.ts';
import { lockStandardZoom } from '../lib/recorder.ts';
import { socket } from '../lib/socket.ts';
import { getKey, pairId } from './session.ts';
import { app, errorText, toast } from './store.ts';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active';
type Facing = 'user' | 'environment';

interface CallStore {
  phase: CallPhase;
  callId: string | null;
  /** Звонок начат как видеозвонок */
  video: boolean;
  isCaller: boolean;
  micOn: boolean;
  camOn: boolean;
  facing: Facing;
  remoteCam: boolean;
  remoteMic: boolean;
  local: MediaStream | null;
  remote: MediaStream | null;
  /** Растёт, когда в потоках меняются дорожки: видео на экране подхватывает их заново. */
  tick: number;
  startedAt: number | null;
  reconnecting: boolean;
  /** Разговор свёрнут в маленькое окно */
  minimized: boolean;
  /** Картинка в картинке: голос в ленте приглушён, его слышно из окна */
  pip: boolean;
  /** Громкость голоса партнёра, 0…1 */
  voiceVolume: number;
  /** Кто на большом экране в видеозвонке */
  videoFocus: 'partner' | 'self';
}

const idle: CallStore = {
  phase: 'idle',
  callId: null,
  video: false,
  isCaller: false,
  micOn: true,
  camOn: false,
  facing: 'user',
  remoteCam: false,
  remoteMic: true,
  local: null,
  remote: null,
  tick: 0,
  startedAt: null,
  reconnecting: false,
  minimized: false,
  pip: false,
  voiceVolume: 1,
  videoFocus: 'partner',
};

export const useCall = create<CallStore>(() => idle);
const get = useCall.getState;
const set = useCall.setState;

export const inCall = (): boolean => get().phase !== 'idle';

export const setPip = (pip: boolean): void => set({ pip });

export const toggleVideoFocus = (): void =>
  set((s) => ({ videoFocus: s.videoFocus === 'partner' ? 'self' : 'partner' }));

export const setVideoFocus = (videoFocus: 'partner' | 'self'): void => set({ videoFocus });

// ——— Выбранные устройства: хранятся на этом телефоне ———

export const devicePrefs = {
  get: (kind: 'mic' | 'cam' | 'speaker'): string => localStorage.getItem(`our.${kind}`) ?? '',
  set: (kind: 'mic' | 'cam' | 'speaker', id: string): void => {
    if (id) localStorage.setItem(`our.${kind}`, id);
    else localStorage.removeItem(`our.${kind}`);
  },
};

function audioConstraints(): MediaTrackConstraints {
  const id = devicePrefs.get('mic');
  return {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    ...(id ? { deviceId: { ideal: id } } : {}),
  };
}

function videoConstraints(facing: Facing): MediaTrackConstraints {
  const id = devicePrefs.get('cam');
  return {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30, max: 30 },
    // Выбранная камера действует, пока человек не нажал «сменить камеру».
    ...(id && facing === 'user' ? { deviceId: { ideal: id } } : { facingMode: { ideal: facing } }),
  };
}

export function mediaErrorText(e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Нет доступа к микрофону или камере. Разрешите его для «Между нами» в настройках телефона';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Микрофон или камера не найдены';
  if (name === 'NotReadableError') return 'Микрофон или камера заняты другим приложением';
  return 'Не удалось включить микрофон';
}

// ——— Состояние соединения ———

type Signal =
  | { t: 'offer'; sdp: string }
  | { t: 'answer'; sdp: string }
  | { t: 'ice'; c: RTCIceCandidateInit }
  | { t: 'media'; cam: boolean; mic: boolean }
  | { t: 'restart' };

let pc: RTCPeerConnection | null = null;
let audioTrack: MediaStreamTrack | null = null;
let videoTrack: MediaStreamTrack | null = null;
let pendingIce: RTCIceCandidateInit[] = [];
let earlySignals: Signal[] = [];
let remoteSdp = '';
let stopRing: (() => void) | null = null;
let lostTimer = 0;
let restartTimer = 0;
let verified = false;
/** Сигналы обрабатываются строго по очереди. */
let chain: Promise<void> = Promise.resolve();

const CONNECT_TIMEOUT_MS = 30_000;
const LOST_TIMEOUT_MS = 20_000;

function cleanup(): void {
  stopRing?.();
  stopRing = null;
  clearTimeout(lostTimer);
  clearTimeout(restartTimer);
  if (pc) {
    pc.onicecandidate = null;
    pc.ontrack = null;
    pc.oniceconnectionstatechange = null;
    pc.onconnectionstatechange = null;
    pc.close();
  }
  pc = null;
  audioTrack?.stop();
  videoTrack?.stop();
  audioTrack = null;
  videoTrack = null;
  pendingIce = [];
  earlySignals = [];
  remoteSdp = '';
  verified = false;
  chain = Promise.resolve();
  set({ ...idle, voiceVolume: get().voiceVolume });
}

function finish(message: string | null): void {
  if (get().phase === 'idle') return;
  cleanup();
  if (message) toast(message);
}

const END_TEXT: Record<CallEndReason, (isCaller: boolean, wasActive: boolean) => string | null> = {
  hangup: () => null,
  declined: (caller) => (caller ? 'Звонок отклонён' : null),
  cancelled: () => null,
  no_answer: (caller) => (caller ? 'Нет ответа' : null),
  lost: (_c, active) => (active ? 'Связь прервалась. Звонок завершён' : null),
  elsewhere: () => null,
  dissolved: () => null,
};

async function getMedia(video: boolean, facing: Facing): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: audioConstraints(),
    video: video ? videoConstraints(facing) : false,
  });
  const track = stream.getVideoTracks()[0];
  if (track) await lockStandardZoom(track);
  return stream;
}

function adoptLocal(stream: MediaStream): void {
  audioTrack = stream.getAudioTracks()[0] ?? null;
  videoTrack = stream.getVideoTracks()[0] ?? null;
  set({ local: stream, camOn: !!videoTrack, micOn: true });
}

// ——— Начать, ответить, завершить ———

export async function startCall(video: boolean, opts: { minimized?: boolean } = {}): Promise<void> {
  if (get().phase !== 'idle') return;
  if (!app().partner) return;
  if (!socket.open) {
    toast('Нет сети. Позвонить не получится');
    return;
  }
  unlockAudio();
  const callId = crypto.randomUUID();
  // Экран звонка открывается сразу, чтобы нажатие чувствовалось.
  set({ phase: 'outgoing', callId, video, isCaller: true, minimized: opts.minimized ?? false });
  let stream: MediaStream;
  try {
    stream = await getMedia(video, 'user');
  } catch (e) {
    if (get().callId !== callId) return;
    cleanup();
    toast(mediaErrorText(e));
    return;
  }
  if (get().callId !== callId) {
    for (const t of stream.getTracks()) t.stop();
    return;
  }
  adoptLocal(stream);
  try {
    await socket.request({ t: 'call:invite', callId, video });
  } catch (e) {
    if (get().callId !== callId) return;
    cleanup();
    toast(errorText(e, 'Не удалось позвонить'));
    return;
  }
  if (get().callId === callId && get().phase === 'outgoing') stopRing = startRinging('outgoing', false);
}

function onIncoming(call: CallState): void {
  if (get().phase !== 'idle') return;
  set({ phase: 'incoming', callId: call.callId, video: call.video, isCaller: false, minimized: false });
  if (app().settings.notifyCalls) stopRing = startRinging('incoming', app().settings.vibration);
  notifyCall(app().partner?.name ?? 'Партнёр');
}

export async function acceptCall(): Promise<void> {
  const { callId, video, phase } = get();
  if (phase !== 'incoming' || !callId) return;
  unlockAudio();
  stopRing?.();
  stopRing = null;
  set({ phase: 'connecting' });
  let stream: MediaStream;
  try {
    stream = await getMedia(video, 'user');
  } catch (first) {
    try {
      // Камера недоступна: отвечаем голосом.
      if (!video) throw first;
      stream = await getMedia(false, 'user');
    } catch (e) {
      if (get().callId !== callId) return;
      socket.send({ t: 'call:decline', callId });
      finish(mediaErrorText(e));
      return;
    }
  }
  if (get().callId !== callId) {
    for (const t of stream.getTracks()) t.stop();
    return;
  }
  adoptLocal(stream);
  // Ответ из кино не закрывает фильм: разговор сразу уходит в маленькое окно.
  if (app().tab === 'cinema') set({ minimized: true });
  try {
    await socket.request({ t: 'call:accept', callId });
  } catch {
    if (get().callId === callId) finish('Звонок уже завершён');
    return;
  }
  if (get().callId === callId) await connectPeer(callId);
}

export function declineCall(): void {
  const { callId } = get();
  if (callId) socket.send({ t: 'call:decline', callId });
  finish(null);
}

export function hangup(): void {
  const { callId } = get();
  if (callId) socket.send({ t: 'call:hangup', callId });
  finish(null);
}

// ——— Соединение ———

async function sendSignal(sig: Signal): Promise<void> {
  const { callId } = get();
  if (!callId) return;
  const blob = await sealBlob(getKey(), sig, callAad(pairId(), callId));
  if (callId === get().callId) socket.send({ t: 'call:signal', callId, blob });
}

const sendMediaState = (): Promise<void> => sendSignal({ t: 'media', cam: get().camOn, mic: get().micOn });

function videoSender(): RTCRtpSender | null {
  return pc?.getTransceivers().find((t) => t.receiver.track.kind === 'video')?.sender ?? null;
}

async function makeOffer(iceRestart: boolean): Promise<void> {
  const peer = pc;
  if (!peer) return;
  const offer = await peer.createOffer({ iceRestart });
  if (peer !== pc) return;
  await peer.setLocalDescription(offer);
  if (peer !== pc) return;
  await sendSignal({ t: 'offer', sdp: offer.sdp ?? '' });
}

async function connectPeer(callId: string): Promise<void> {
  try {
    await createPeer(callId);
  } catch {
    if (get().callId === callId) endWith('Не удалось соединиться');
  }
}

async function createPeer(callId: string): Promise<void> {
  let iceServers: RTCIceServer[] = [];
  try {
    iceServers = (await api<{ iceServers: RTCIceServer[] }>('GET', '/api/turn')).iceServers;
  } catch {
    // Без списка серверов звонок всё равно попробует соединиться напрямую.
  }
  if (get().callId !== callId || get().phase === 'idle' || pc) return;

  const peer = new RTCPeerConnection({ iceServers });
  pc = peer;
  const remote = new MediaStream();
  set({ remote, phase: 'connecting' });

  peer.ontrack = (e) => {
    if (!remote.getTracks().includes(e.track)) remote.addTrack(e.track);
    const bump = () => set({ tick: get().tick + 1 });
    e.track.onmute = bump;
    e.track.onunmute = bump;
    bump();
  };
  peer.onicecandidate = (e) => {
    if (e.candidate) void sendSignal({ t: 'ice', c: e.candidate.toJSON() });
  };
  peer.oniceconnectionstatechange = onIceState;
  peer.onconnectionstatechange = onIceState;

  clearTimeout(lostTimer);
  lostTimer = window.setTimeout(() => endWith('Не удалось соединиться'), CONNECT_TIMEOUT_MS);

  if (get().isCaller) {
    const stream = get().local ?? new MediaStream();
    // Обе дорожки заводятся сразу. Камеру потом можно включить без пересогласования.
    if (audioTrack) peer.addTransceiver(audioTrack, { direction: 'sendrecv', streams: [stream] });
    else peer.addTransceiver('audio', { direction: 'sendrecv' });
    if (videoTrack) peer.addTransceiver(videoTrack, { direction: 'sendrecv', streams: [stream] });
    else peer.addTransceiver('video', { direction: 'sendrecv' });
    await makeOffer(false);
  }
  if (pc !== peer) return;
  const queued = earlySignals;
  earlySignals = [];
  for (const sig of queued) enqueue(sig);
}

function enqueue(sig: Signal): void {
  const id = get().callId;
  chain = chain
    .then(() => id === get().callId ? handleSignal(sig) : undefined)
    .catch(() => {
      if (id !== get().callId) return;
      if (sig.t === 'offer' || sig.t === 'answer') endWith('Не удалось соединиться');
    });
}

async function flushIce(): Promise<void> {
  const list = pendingIce;
  pendingIce = [];
  for (const c of list) await pc?.addIceCandidate(c).catch(() => {});
}

async function handleSignal(sig: Signal): Promise<void> {
  if (sig.t === 'media') {
    set({ remoteCam: sig.cam, remoteMic: sig.mic });
    return;
  }
  if (!pc) {
    earlySignals.push(sig);
    return;
  }
  switch (sig.t) {
    case 'offer': {
      if (get().isCaller) return;
      await pc.setRemoteDescription({ type: 'offer', sdp: sig.sdp });
      remoteSdp = sig.sdp;
      for (const tr of pc.getTransceivers()) {
        const track = tr.receiver.track.kind === 'audio' ? audioTrack : videoTrack;
        tr.direction = 'sendrecv';
        if (tr.sender.track !== track) await tr.sender.replaceTrack(track);
      }
      await flushIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await sendSignal({ t: 'answer', sdp: answer.sdp ?? '' });
      await sendMediaState();
      return;
    }
    case 'answer':
      if (!get().isCaller) return;
      await pc.setRemoteDescription({ type: 'answer', sdp: sig.sdp });
      remoteSdp = sig.sdp;
      await flushIce();
      await sendMediaState();
      return;
    case 'ice':
      if (pc.remoteDescription) await pc.addIceCandidate(sig.c).catch(() => {});
      else pendingIce.push(sig.c);
      return;
    case 'restart':
      if (get().isCaller) await makeOffer(true);
      return;
  }
}

/** Звонок завершает эта сторона: вторая увидит обычное «завершён». */
function endWith(message: string): void {
  const { callId } = get();
  if (callId) socket.send({ t: 'call:hangup', callId });
  finish(message);
}

function requestRestart(): void {
  if (!pc || !socket.open) return;
  if (get().isCaller) void makeOffer(true).catch(() => {});
  else void sendSignal({ t: 'restart' });
}

function onIceState(): void {
  if (!pc) return;
  const st = pc.iceConnectionState;
  const failed = st === 'failed' || st === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'disconnected';
  if (!failed && (st === 'connected' || st === 'completed' || pc.connectionState === 'connected')) {
    clearTimeout(lostTimer);
    clearTimeout(restartTimer);
    lostTimer = 0;
    set({ phase: 'active', reconnecting: false, startedAt: get().startedAt ?? Date.now() });
    if (!verified) void verifyPeer();
    return;
  }
  if (failed) {
    if (get().phase !== 'active') return;
    // Короткий обрыв сети разговор пытается пережить сам.
    set({ reconnecting: true });
    clearTimeout(restartTimer);
    restartTimer = window.setTimeout(requestRestart, st === 'failed' ? 0 : 2500);
    if (!lostTimer) {
      lostTimer = window.setTimeout(() => endWith('Связь прервалась. Звонок завершён'), LOST_TIMEOUT_MS);
    }
  }
}

/**
 * Отпечаток сертификата на живом соединении должен совпасть с тем, что пришёл в закрытом блоке.
 * Блок сервер подменить не может, значит и собеседника по дороге подменить нельзя.
 */
async function verifyPeer(): Promise<void> {
  const peer = pc;
  if (!peer || !remoteSdp) return;
  const expected = [...remoteSdp.matchAll(/a=fingerprint:\S+ (\S+)/g)].map((m) => m[1]!.toUpperCase());
  try {
    const stats = await peer.getStats();
    let certId: string | undefined;
    stats.forEach((s: { type: string; remoteCertificateId?: string }) => {
      if (s.type === 'transport' && s.remoteCertificateId) certId = s.remoteCertificateId;
    });
    const cert = certId ? (stats.get(certId) as { fingerprint?: string } | undefined) : undefined;
    // Браузер не отдал сертификат в статистике: остаётся его собственная проверка DTLS по тому же блоку.
    if (!cert?.fingerprint) return;
    if (peer !== pc) return;
    if (!expected.includes(cert.fingerprint.toUpperCase())) {
      endWith('Не удалось подтвердить соединение');
      return;
    }
    verified = true;
  } catch {
    // статистика недоступна, см. выше
  }
}

// ——— Кнопки разговора ———

export function toggleMic(): void {
  if (!audioTrack) return;
  audioTrack.enabled = !audioTrack.enabled;
  set({ micOn: audioTrack.enabled });
  void sendMediaState();
}

let changingCamera = false;
async function setCamera(on: boolean, facing: Facing): Promise<void> {
  if (changingCamera) return;
  changingCamera = true;
  try {
    await changeCamera(on, facing);
  } catch (e) {
    toast(mediaErrorText(e));
  } finally {
    changingCamera = false;
  }
}

async function changeCamera(on: boolean, facing: Facing): Promise<void> {
  const local = get().local;
  if (!local) return;
  if (videoTrack) {
    videoTrack.stop();
    local.removeTrack(videoTrack);
    videoTrack = null;
  }
  if (on) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(facing) });
      const next = s.getVideoTracks()[0] ?? null;
      if (next) await lockStandardZoom(next);
      if (get().local !== local) {
        next?.stop();
        return;
      }
      videoTrack = next;
    } catch (e) {
      toast(mediaErrorText(e));
    }
    if (get().local !== local) return;
    if (videoTrack) local.addTrack(videoTrack);
  }
  await videoSender()?.replaceTrack(videoTrack);
  if (get().local !== local) return;
  set({ camOn: !!videoTrack, facing, tick: get().tick + 1 });
  void sendMediaState();
}

export const toggleCam = (): Promise<void> => setCamera(!get().camOn, get().facing);

export const switchCamera = (): Promise<void> =>
  setCamera(true, get().facing === 'user' ? 'environment' : 'user');

export const setMinimized = (minimized: boolean): void => set({ minimized });

const trackDead = (t: MediaStreamTrack | null): boolean => !t || t.readyState !== 'live';

let reviving: Promise<void> | null = null;
let askedOnTap = false;

/**
 * После фона телефон гасит микрофон и камеру: дорожка остаётся, но молчит или закрывается.
 * Когда приложение снова на экране, проверяем дорожки и, если нужно, включаем их заново. Звонок не рвём.
 */
export function reviveMedia(): Promise<void> {
  reviving ??= revive().catch(() => {
    if (inCall()) toast('Не удалось восстановить камеру или микрофон');
  }).finally(() => {
    reviving = null;
  });
  return reviving;
}

async function revive(): Promise<void> {
  const s = get();
  if (s.phase === 'idle' || s.phase === 'incoming' || !s.local) return;
  if (audioTrack) audioTrack.enabled = s.micOn;
  if (videoTrack) videoTrack.enabled = true;
  // Телефон иногда возвращает дорожки сам, через мгновение после возвращения.
  if (audioTrack?.muted || videoTrack?.muted) await new Promise((r) => setTimeout(r, 700));
  if (get().local !== s.local || get().phase === 'idle') return;

  const audioDead = trackDead(audioTrack) || !!audioTrack?.muted;
  const videoDead = !changingCamera && get().camOn && s.camOn && (trackDead(videoTrack) || !!videoTrack?.muted);
  if (!audioDead && !videoDead) {
    set({ tick: get().tick + 1 });
    return;
  }
  let stream: MediaStream;
  try {
    stream = await getMedia(videoDead, s.facing);
  } catch {
    // Телефон мог ещё не отдать микрофон: спросим снова при первом касании.
    if (!askedOnTap) {
      askedOnTap = true;
      window.addEventListener(
        'pointerdown',
        () => {
          askedOnTap = false;
          void reviveMedia();
        },
        { once: true, passive: true },
      );
    }
    return;
  }
  if (get().local !== s.local || get().phase === 'idle') {
    for (const t of stream.getTracks()) t.stop();
    return;
  }
  const nextAudio = stream.getAudioTracks()[0] ?? null;
  const nextVideo = stream.getVideoTracks()[0] ?? null;
  if (audioDead && nextAudio) {
    nextAudio.enabled = get().micOn;
    if (audioTrack) {
      audioTrack.stop();
      s.local.removeTrack(audioTrack);
    }
    s.local.addTrack(nextAudio);
    audioTrack = nextAudio;
    const sender = pc?.getSenders().find((x) => x.track?.kind === 'audio');
    await sender?.replaceTrack(nextAudio);
  } else {
    nextAudio?.stop();
  }
  if (videoDead && nextVideo && get().camOn && !changingCamera && get().local === s.local) {
    await lockStandardZoom(nextVideo);
    if (get().local !== s.local || !get().camOn || changingCamera) {
      nextVideo.stop();
      return;
    }
    if (videoTrack) {
      videoTrack.stop();
      s.local.removeTrack(videoTrack);
    }
    s.local.addTrack(nextVideo);
    videoTrack = nextVideo;
    await videoSender()?.replaceTrack(nextVideo);
  } else {
    nextVideo?.stop();
  }
  set({ tick: get().tick + 1 });
  void sendMediaState();
}
export const setVoiceVolume = (v: number): void => set({ voiceVolume: Math.min(1, Math.max(0, v)) });

// ——— События сервера ———

export function handleCallEvent(ev: ServerEvent): void {
  const s = get();
  switch (ev.t) {
    case 'call:incoming':
      onIncoming(ev.call);
      return;
    case 'call:accepted':
      if (ev.callId !== s.callId || s.phase !== 'outgoing') return;
      stopRing?.();
      stopRing = null;
      set({ phase: 'connecting' });
      void connectPeer(ev.callId);
      return;
    case 'call:ended': {
      if (ev.callId !== s.callId) return;
      finish(END_TEXT[ev.reason](s.isCaller, s.phase === 'active'));
      return;
    }
    case 'call:signal': {
      if (ev.callId !== s.callId) return;
      openBlob<Signal>(getKey(), ev.blob, callAad(pairId(), ev.callId)).then((sig) => {
        if (ev.callId === get().callId) enqueue(sig);
      }, () => {
        if (ev.callId !== get().callId) return;
        // Блок не расшифровался: его подменили или он не от нашей пары.
        endWith('Не удалось подтвердить соединение');
      });
      return;
    }
  }
}

/** Сокет открылся заново: сверяем, что сервер думает о звонке. */
export function syncCallOnHello(hello: HelloEvent): void {
  const s = get();
  const call = hello.call;
  if (s.phase === 'idle') {
    if (!call) return;
    if (call.state === 'ringing' && call.from !== app().me?.id) onIncoming(call);
    // Разговор числится за этим телефоном, а соединения уже нет (страницу перезагрузили).
    else if (call.state === 'active' && call.myDevice === app().deviceId) {
      socket.send({ t: 'call:hangup', callId: call.callId });
    }
    return;
  }
  if (!call || call.callId !== s.callId) {
    finish(s.phase === 'active' ? 'Связь прервалась. Звонок завершён' : null);
    return;
  }
  if (call.state !== 'active') return;
  if (call.myDevice !== app().deviceId) {
    finish(null);
    return;
  }
  socket.send({ t: 'call:rejoin', callId: s.callId });
  if (s.phase === 'outgoing' && s.local) {
    stopRing?.();
    stopRing = null;
    set({ phase: 'connecting' });
    void connectPeer(call.callId);
  } else if (pc) {
    void sendMediaState();
    if (s.reconnecting || s.phase === 'connecting') requestRestart();
  }
}

export const resetCall = (): void => cleanup();
