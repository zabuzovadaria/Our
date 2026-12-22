import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';

export interface Q {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Q {
  kind: 'postgres' | 'pglite';
  tx<T>(fn: (q: Q) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

const INT8 = 20;

const SCHEMA = `
create table if not exists pairs (
  id uuid primary key,
  key_fp text not null unique,
  pair_code text not null unique,
  invite_hash text,
  invite_expires bigint,
  invite_attempts int not null default 0,
  created_at bigint not null,
  joined_at bigint
);

create table if not exists users (
  id uuid primary key,
  pair_id uuid not null references pairs(id) on delete cascade,
  name text not null,
  avatar_media uuid,
  created_at bigint not null,
  last_seen bigint
);
create index if not exists users_pair on users(pair_id);

create table if not exists devices (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  public_key text not null,
  session_hash text not null unique,
  label text not null default '',
  created_at bigint not null,
  last_seen bigint not null
);
create index if not exists devices_user on devices(user_id);

create table if not exists settings (
  user_id uuid primary key references users(id) on delete cascade,
  notify_messages boolean not null default true,
  notify_calls boolean not null default true,
  notify_hearts boolean not null default true,
  notify_cinema boolean not null default true,
  vibration boolean not null default true,
  heart_sound boolean not null default true,
  theme text not null default 'dark',
  cinema_offer_call boolean not null default true,
  cinema_volume int not null default 40
);

create table if not exists messages (
  id uuid primary key,
  seq bigserial unique,
  pair_id uuid not null references pairs(id) on delete cascade,
  sender_id uuid,
  kind text not null,
  body text not null,
  iv text,
  client_ts bigint not null,
  created_at bigint not null,
  delivered_at bigint,
  read_at bigint,
  listened_at bigint
);
create index if not exists messages_pair_seq on messages(pair_id, seq);

create table if not exists media (
  id uuid primary key,
  pair_id uuid not null references pairs(id) on delete cascade,
  uploader_id uuid not null,
  iv text not null,
  size int not null,
  created_at bigint not null
);
create index if not exists media_pair on media(pair_id);

create table if not exists cinema_films (
  id uuid primary key,
  pair_id uuid not null references pairs(id) on delete cascade,
  uploader_id uuid not null,
  name text not null,
  mime text not null,
  size bigint not null,
  received bigint not null default 0,
  ready boolean not null default false,
  created_at bigint not null
);
create index if not exists cinema_films_pair on cinema_films(pair_id);

create table if not exists push_subscriptions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  device_id uuid not null references devices(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  platform text not null default '',
  created_at bigint not null
);
create index if not exists push_user on push_subscriptions(user_id);

create table if not exists call_log (
  id uuid primary key,
  pair_id uuid not null references pairs(id) on delete cascade,
  video boolean not null,
  started_at bigint not null,
  ended_at bigint not null
);

create table if not exists pending_wraps (
  id uuid primary key,
  pair_id uuid not null references pairs(id) on delete cascade,
  public_key text not null,
  token_hash text not null,
  status text not null default 'pending',
  user_id uuid,
  eph_pub text,
  iv text,
  ct text,
  created_at bigint not null,
  expires_at bigint not null
);
`;

const MIGRATE = `
alter table messages add column if not exists edited_at bigint;
alter table messages add column if not exists deleted_at bigint;
create table if not exists reactions (
  message_id uuid not null references messages(id) on delete cascade,
  user_id uuid not null,
  emoji text not null,
  primary key (message_id, user_id)
);
`;

async function openPostgres(url: string): Promise<Db> {
  const pg = (await import('pg')).default;
  pg.types.setTypeParser(INT8, (v: string) => Number(v));
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  // База перезапустилась: простаивающее соединение рвётся, пул откроет новое. Без обработчика упал бы весь сервер.
  pool.on('error', (err) => console.error('postgres:', err.message));
  const run = async <T>(sql: string, params?: unknown[]): Promise<T[]> =>
    (await pool.query(sql, params as any[])).rows as T[];
  return {
    kind: 'postgres',
    query: run,
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('begin');
        const out = await fn({
          query: async <T>(sql: string, params?: unknown[]) =>
            (await client.query(sql, params as any[])).rows as T[],
        });
        await client.query('commit');
        return out;
      } catch (e) {
        await client.query('rollback').catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
    async exec(sql) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

async function openPglite(dir: string): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  fs.mkdirSync(dir, { recursive: true });
  const db = await PGlite.create(dir, { parsers: { [INT8]: (v: string) => Number(v) } });
  return {
    kind: 'pglite',
    async query<T>(sql: string, params?: unknown[]) {
      return (await db.query<T>(sql, params as any[])).rows;
    },
    tx(fn) {
      return db.transaction((t) =>
        fn({
          query: async <T>(sql: string, params?: unknown[]) => (await t.query<T>(sql, params as any[])).rows,
        }),
      );
    },
    async exec(sql) {
      await db.exec(sql);
    },
    async close() {
      await db.close();
    },
  };
}

export async function openDb(): Promise<Db> {
  const db = config.databaseUrl
    ? await openPostgres(config.databaseUrl)
    : await openPglite(path.join(config.dataDir, 'pglite'));
  await db.exec(SCHEMA);
  await db.exec(MIGRATE);
  return db;
}
