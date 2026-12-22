import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Приложение для Android — оболочка вокруг сайта. Экран, чат, звонки и кино те же, что в браузере,
 * а оболочка даёт то, чего у сайта нет: свои кнопки «назад», значок, запуск без строки браузера.
 *
 * Сайт открывается с боевого адреса, поэтому вход, ключи и уведомления работают как в браузере,
 * а обновление сайта сразу видно и в приложении: пересобирать APK для этого не нужно.
 */
const config: CapacitorConfig = {
  appId: 'ru.mezhdunami.app',
  appName: 'Между нами',
  webDir: 'www',
  backgroundColor: '#0f1118',
  server: {
    url: 'https://24mezhdunami.ru',
    androidScheme: 'https',
    cleartext: false,
    errorPath: 'offline.html',
    // Всё остальное (ВК, YouTube, чужие ссылки) открывается снаружи приложения.
    allowNavigation: ['24mezhdunami.ru'],
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0f1118',
  },
};

export default config;
