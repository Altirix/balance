import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { Database } from '../../src/db/client';
import { dbSchema } from '../../src/db/client';
import { migrateConnection } from '../../src/db/migrate';

/** An empty in-memory PGlite database with all migrations applied. */
export interface TestDb {
  client: PGlite;
  db: Database;
}

/**
 * One migrated database per test file (Vitest gives each file its own modules), emptied before
 * each test. Starting PGlite and loading the schema costs about 200 ms to 1.4 s; emptying the
 * tables about 12 ms. A test that closes the client gets a new database on the next open.
 */
let shared: Promise<{ client: PGlite; tables: string }> | undefined;

async function migratedDatabase(): Promise<{ client: PGlite; tables: string }> {
  const client = new PGlite();
  await migrateConnection(client);
  const { rows } = await client.query<{ tables: string }>(
    `SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') AS tables
       FROM pg_tables
      WHERE schemaname NOT IN ('pg_catalog', 'information_schema', 'drizzle')`,
  );
  return { client, tables: rows[0]?.tables ?? '' };
}

/**
 * Empties every table and stops every LISTEN of the previous test. `replica` skips the triggers
 * that keep the event log append-only (TRUNCATE is refused otherwise).
 */
async function empty(client: PGlite, tables: string): Promise<void> {
  await client.exec(`
    UNLISTEN *;
    SET session_replication_role = replica;
    TRUNCATE ${tables} RESTART IDENTITY CASCADE;
    SET session_replication_role = origin;
  `);
}

/** The test file's database, empty, with the drizzle-kit migrations applied. */
export async function openTestDb(): Promise<TestDb> {
  let current = shared === undefined ? undefined : await shared;
  if (current === undefined || current.client.closed) {
    shared = migratedDatabase();
    current = await shared;
  } else {
    await empty(current.client, current.tables);
  }
  return { client: current.client, db: drizzle(current.client, { schema: dbSchema }) };
}
