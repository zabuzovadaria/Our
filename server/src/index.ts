import { buildApp } from './app.ts';
import { config } from './config.ts';
import { ctx } from './ctx.ts';

if (config.production && !config.publicOrigin) {
  console.error('PUBLIC_ORIGIN не задан. Укажите адрес сайта, например https://our.example.com');
  process.exit(1);
}

const app = await buildApp();
await app.listen({ port: config.port, host: config.host });
console.log(`Между нами: сервер на http://${config.host}:${config.port}, база: ${ctx.db.kind}`);

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    app.close().finally(() => process.exit(0));
  });
}
