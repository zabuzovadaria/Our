// Мост к оболочке Android. В браузере его нет: там работают обычные возможности страницы.

export interface NativeApp {
  pipAvailable: () => boolean;
  enterPip: () => void;
  exitPip: () => void;
  setCallActive: (on: boolean) => void;
  vibrate?: (pattern: string) => void;
  notify?: (title: string, body: string, tag: string, url: string, vibrate: string) => void;
  setLoggedIn?: (on: boolean) => void;
  keepScreenOn?: (on: boolean) => void;
  notificationsOn?: () => boolean;
  notificationsDenied?: () => boolean;
  requestNotifications?: () => void;
  setNotifyEnabled?: (on: boolean) => void;
  copyText?: (text: string) => void;
  shareText?: (text: string) => void;
  saveFile?: (base64: string, name: string, mime: string, share: boolean) => void;
  /** Полноэкранное кино: держим альбомную ориентацию. */
  setLandscape?: (on: boolean) => void;
  playFeedback?: (kind: 'heart' | 'incoming' | 'outgoing') => void;
  stopRingtone?: () => void;
}

export const nativeApp = (): NativeApp | null => {
  const bridge = (window as Window & { MezhduNamiNative?: NativeApp }).MezhduNamiNative;
  return bridge ?? null;
};

export const isNativeApp = (): boolean =>
  !!nativeApp() || !!(window as Window & { __MEZHDU_ANDROID?: boolean }).__MEZHDU_ANDROID;
