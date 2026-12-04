import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import type { ApiConfig } from '../config';
import * as schema from './schema/index';

/** Table definitions bound to the Drizzle instance. */
export const dbSchema = schema;

/** Schema type of the API database. */
export type DbSchema = typeof schema;

/**
 * Driver-neutral database handle. Production passes node-postgres; tests pass PGlite.
 * Both Drizzle drivers extend `PgDatabase`, so the store code is the same for both.
 */
export type Database = PgDatabase<PgQueryResultHKT, DbSchema>;

/** Transaction handle passed to `Database.transaction` callbacks. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Pool and Drizzle instance for production. Call `close()` on shutdown. */
export interface DbClient {
  db: NodePgDatabase<DbSchema>;
  pool: pg.Pool;
  close: () => Promise<void>;
}

/** Creates the node-postgres pool and Drizzle instance from the API configuration. */
export function createDbClient(
  config: Pick<ApiConfig, 'databaseUrl'>,
  maxConnections = 10,
): DbClient {
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: maxConnections });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
