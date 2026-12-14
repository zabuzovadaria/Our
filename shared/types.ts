// Типы, общие для сервера и клиента. Только описания, без кода.

export type MessageKind =
  | 'text'
  | 'sticker'
  | 'heart'
  | 'voice'
  | 'video_note'
  | 'photo'
  | 'video'
  | 'file'
  | 'system';

/** Сообщение в том виде, в каком его хранит и отдаёт сервер. */
export interface WireMessage {
  id: string;
  seq: number;
  /** null у служебной строки */
  senderId: string | null;
  kind: MessageKind;
  /** Шифротекст в base64. У служебной строки — открытый JSON без личного содержания. */
  body: string;
  iv: string | null;
  clientTs: number;
  createdAt: number;
  deliveredAt: number | null;
  readAt: number | null;
  listenedAt: number | null;
  editedAt?: number | null;
  deletedAt?: number | null;
  reactions?: { userId: string; emoji: string }[];
}

export interface OutgoingMessage {
  id: string;
  kind: Exclude<MessageKind, 'system'>;
  body: string;
  iv: string;
  clientTs: number;
}

export type SystemBody =
  | { type: 'pair_created' }
  | { type: 'call_ended'; dur: number; video: boolean }
  | { type: 'call_missed'; video: boolean; from: string }
  | { type: 'cinema_started' };

export interface PublicUser {
  id: string;
  name: string;
  /** id зашифрованного файла с картинкой профиля */
  avatar: string | null;
  lastSeen: number | null;
}

export type Theme = 'dark' | 'light' | 'system';

export interface Settings {
  notifyMessages: boolean;
  notifyCalls: boolean;
  notifyHearts: boolean;
  notifyCinema: boolean;
  vibration: boolean;
  heartSound: boolean;
  theme: Theme;
  cinemaOfferCall: boolean;
  cinemaVolume: number;
}

export interface MeResponse {
  me: PublicUser;
  partner: (PublicUser & { online: boolean }) | null;
  pair: { id: string; createdAt: number; joinedAt: number | null; inviteExpiresAt: number | null };
  settings: Settings;
  deviceId: string;
  vapidPublicKey: string;
}

export interface DeviceInfo {
  id: string;
  label: string;
  createdAt: number;
  lastSeen: number;
  current: boolean;
}

export interface LinkRequestInfo {
  id: string;
  publicKey: string;
  createdAt: number;
  expiresAt: number;
}

export type CallEndReason =
  | 'hangup'
  | 'declined'
  | 'cancelled'
  | 'no_answer'
  | 'lost'
  | 'elsewhere'
  | 'dissolved';

export interface CallState {
  callId: string;
  video: boolean;
  state: 'ringing' | 'active';
  from: string;
  startedAt: number | null;
  /** Устройство, на котором идёт разговор с моей стороны. null, пока никто не ответил. */
  myDevice: string | null;
}

export interface CinemaRoom {
  blob: string;
  setBy: string;
  members: string[];
}

export interface HelloEvent {
  t: 'hello';
  serverTime: number;
  partnerOnline: boolean;
  partnerLastSeen: number | null;
  call: CallState | null;
  cinema: CinemaRoom | null;
  links: LinkRequestInfo[];
}

/** События сервера. */
export type ServerEvent =
  | HelloEvent
  | { t: 'ack'; rid: number; ok: true; data?: unknown }
  | { t: 'ack'; rid: number; ok: false; code: string; message: string }
  | { t: 'message:new'; message: WireMessage }
  | { t: 'message:edited'; message: WireMessage }
  | { t: 'message:deleted'; id: string; deletedAt: number }
  | { t: 'message:reacted'; id: string; reactions: { userId: string; emoji: string }[] }
  | {
      t: 'message:status';
      items: { id: string; deliveredAt: number | null; readAt: number | null; listenedAt: number | null }[];
    }
  | { t: 'typing'; on: boolean }
  | { t: 'presence'; online: boolean; lastSeen: number | null }
  | { t: 'heart:pulse'; on: boolean }
  | { t: 'call:incoming'; call: CallState }
  | { t: 'call:accepted'; callId: string; startedAt: number; device: string }
  | { t: 'call:ended'; callId: string; reason: CallEndReason }
  | { t: 'call:signal'; callId: string; blob: string }
  | { t: 'cinema:invite'; room: CinemaRoom; serverTime: number }
  | { t: 'cinema:accepted'; user: string }
  | { t: 'cinema:declined'; user: string }
  | { t: 'cinema:state'; blob: string; serverTime: number }
  | { t: 'cinema:countdown'; blob: string; serverTime: number }
  | { t: 'cinema:left'; user: string }
  | { t: 'cinema:closed' }
  | { t: 'pair:joined'; partner: PublicUser }
  | { t: 'pair:dissolved' }
  | { t: 'profile'; user: PublicUser }
  | { t: 'history:cleared' }
  | { t: 'link:request'; request: LinkRequestInfo }
  | { t: 'link:closed'; id: string }
  | { t: 'session:revoked' };
