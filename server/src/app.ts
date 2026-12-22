import fs from 'node:fs';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { originAllowed } from './auth.ts';
import { config, limits } from './config.ts';
import { ctx } from './ctx.ts';
import { openDb } from './db.ts';
import { initPush } from './push.ts';
import { registerAccountRoutes } from './routes/account.ts';
import { registerCinemaFilmRoutes } from './routes/cinema-films.ts';
import { registerContentRoutes } from './routes/content.ts';
import { HttpError } from './util.ts';
import { registerWs } from './ws.ts';

function contentSecurityPolicy(): string {
  const ws = config.publicOrigin ? ` ${config.publicOrigin.replace(/^http/, 'ws')}` : '';
  return [
    "default-src 'self'",
    "script-src 'self' https://www.youtube.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    `connect-src 'self'${ws}`,
    'frame-src https://www.youtube.com https://www.youtube-nocookie.com https://vk.com https://vkvideo.ru',
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: config.logLevel },
    trustProxy: config.production,
    bodyLimit: 64 * 1024,
  });
  ctx.log = app.log;
  ctx.db = await openDb();
  initPush();

  await app.register(cookie);
  await app.register(websocket, { options: { maxPayload: limits.wsPayloadBytes } });

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_req, payload, done) => {
    done(null, payload);
  });

  const csp = contentSecurityPolicy();
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(self), microphone=(self), picture-in-picture=(self), geolocation=()');
    reply.header('Content-Security-Policy', csp);
    if (config.production) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');

    if (req.url.startsWith('/api/')) {
      reply.header('Cache-Control', 'no-store');
      // Изменяющий запрос должен прийти с нашей страницы и нести свой заголовок:
      // чужой сайт не сможет выполнить действие от имени пары.
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        if (req.headers['x-our'] !== '1' || !originAllowed(req)) {
          throw new HttpError(403, 'origin', 'Запрос отклонён');
        }
      }
    }
  });

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.code, message: err.message });
    }
    if (err.statusCode === 413) {
      return reply.code(413).send({ error: 'too_large', message: 'Файл слишком большой: можно до 20 МБ' });
    }
    if (err.validation || (err.statusCode && err.statusCode < 500)) {
      return reply.code(err.statusCode ?? 400).send({ error: 'bad_request', message: 'Запрос не принят' });
    }
    req.log.error({ err: err.message }, 'request failed');
    return reply.code(500).send({ error: 'server', message: 'Что-то пошло не так' });
  });

  registerAccountRoutes(app);
  registerContentRoutes(app);
  registerCinemaFilmRoutes(app);
  registerWs(app);

  // Собранный сайт отдаёт тот же сервер. В разработке его раздаёт Vite.
  if (fs.existsSync(config.webDist)) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      setHeaders(res, file) {
        const hashed = file.includes('/assets/');
        res.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/ws')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not_found', message: 'Не найдено' });
    });
  }

  app.addHook('onClose', async () => {
    await ctx.db.close();
  });
  return app;
}
