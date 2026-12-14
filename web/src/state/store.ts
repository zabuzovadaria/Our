import { create } from 'zustand';
import type { LinkRequestInfo, MeResponse, PublicUser, Settings } from '../../../shared/types.ts';

export type Tab = 'chat' | 'cinema' | 'settings';
export type Phase = 'loading' | 'start' | 'invite' | 'verify' | 'ready';
export type SettingsPage =
  | 'profile'
  | 'pair'
  | 'security'
  | 'notifications'
  | 'sound'
  | 'calls'
  | 'appearance'
  | 'cinema'
  | 'app'
  | 'data';

export const DEFAULT_SETTINGS: Settings = {
  notifyMessages: true,
  notifyCalls: true,
  notifyHearts: true,
  notifyCinema: true,
  vibration: true,
  heartSound: true,
  theme: 'dark',
  cinemaOfferCall: true,
  cinemaVolume: 40,
};

export interface AppState {
  phase: Phase;
  me: PublicUser | null;
  partner: PublicUser | null;
  partnerOnline: boolean;
  partnerTyping: boolean;
  pair: MeResponse['pair'] | null;
  settings: Settings;
  deviceId: string;
  vapidPublicKey: string;
  /** 12 цифр для сверки ключа */
  pairCode: string;
  /** Сокет открыт */
  connected: boolean;
  tab: Tab;
  settingsPage: SettingsPage | null;
  /** Шторка чата поверх кино */
  cinemaChat: boolean;
  toast: { id: number; text: string } | null;
  /** Запросы на вход с нового телефона, ждущие «Это я» */
  links: LinkRequestInfo[];
  /** Пояснение на стартовом экране, например после выхода */
  startNotice: string | null;
}

const initial: AppState = {
  phase: 'loading',
  me: null,
  partner: null,
  partnerOnline: false,
  partnerTyping: false,
  pair: null,
  settings: DEFAULT_SETTINGS,
  deviceId: '',
  vapidPublicKey: '',
  pairCode: '',
  connected: false,
  tab: 'chat',
  settingsPage: null,
  cinemaChat: false,
  toast: null,
  links: [],
  startNotice: null,
};

export const useApp = create<AppState>(() => initial);

export const app = (): AppState => useApp.getState();
export const setApp = useApp.setState;

export function resetApp(notice: string | null = null): void {
  useApp.setState({ ...initial, phase: 'start', startNotice: notice });
}

let toastId = 0;
let toastTimer = 0;

export function toast(text: string, ms = 3200): void {
  const id = ++toastId;
  useApp.setState({ toast: { id, text } });
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    if (app().toast?.id === id) useApp.setState({ toast: null });
  }, ms);
}

/** Текст ошибки для человека: у наших ошибок он уже готов. */
export function errorText(e: unknown, fallback = 'Что-то пошло не так'): string {
  return e instanceof Error && e.message ? e.message : fallback;
}
