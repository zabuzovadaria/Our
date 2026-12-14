import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db.ts';

/** Общие объекты процесса. Заполняются в buildApp до первого запроса. */
export const ctx = {
  db: null as unknown as Db,
  log: null as unknown as FastifyBaseLogger,
};
