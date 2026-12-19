import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { ApiConfig } from '../config';
import * as schema from './schema/index';

export const dbSchema = schema;

type DbSchema = typeof schema;

/** node-postgres in production, PGlite in tests: both extend `PgDatabase`. */
export type Database = PgDatabase<PgQueryResultHKT, DbSchema>;

export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** The production pool and Drizzle instance. Call `close()` on shutdown. */
export function createDbClient(
  config: Pick<ApiConfig, 'databaseUrl'>,
  maxConnections = 10,
): { db: NodePgDatabase<DbSchema>; pool: pg.Pool; close: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: maxConnections });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
