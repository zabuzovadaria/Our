import fs from 'node:fs';
import path from 'node:path';
import * as webpush from 'web-push';
import { config } from './config.ts';
import { ctx } from './ctx.ts';
import { settingsOf } from './pairs.ts';

export type PushTopic = 'messages' | 'calls' | 'hearts' | 'cinema';

/** В уведомлении только готовые фразы. Текста, записи и ссылки здесь нет: сервер их не знает. */
export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  url: string;
  renotify?: boolean;
  vibrate?: number[];
}

let keys = { publicKey: '', privateKey: '' };

export function initPush(): void {
  if (config.vapid.publicKey && config.vapid.privateKey) {
    keys = { publicKey: config.vapid.publicKey, privateKey: config.vapid.privateKey };
    return;
  }
  // Ключи не заданы в окружении: держим свою пару в папке данных, чтобы подписки переживали перезапуск.
  const file = path.join(config.dataDir, 'vapid.json');
  if (fs.existsSync(file)) {
    keys = JSON.parse(fs.readFileSync(file, 'utf8'));
    return;
  }
  keys = webpush.generateVAPIDKeys();
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(keys), { mode: 0o600 });
}

export const vapidPublicKey = (): string => keys.publicKey;

const TOPIC_FLAG = {
  messages: 'notifyMessages',
  calls: 'notifyCalls',
  hearts: 'notifyHearts',
  cinema: 'notifyCinema',
} as const;

export async function pushTo(userId: string, topic: PushTopic, payload: PushPayload): Promise<void> {
  try {
    const settings = await settingsOf(userId);
    if (!settings[TOPIC_FLAG[topic]]) return;
    const subs = await ctx.db.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
      'select id, endpoint, p256dh, auth from push_subscriptions where user_id = $1',
      [userId],
    );
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification(
            { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify(payload),
            {
              vapidDetails: { subject: config.vapid.subject, ...keys },
              TTL: topic === 'calls' ? 45 : 24 * 3600,
              urgency: topic === 'calls' || topic === 'hearts' ? 'high' : 'normal',
            },
          );
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await ctx.db.query('delete from push_subscriptions where id = $1', [s.id]);
          } else {
            ctx.log.warn({ status, topic }, 'push failed');
          }
        }
      }),
    );
  } catch (e) {
    ctx.log.warn({ err: (e as Error).message }, 'push error');
  }
}
