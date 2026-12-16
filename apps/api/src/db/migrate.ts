import { fileURLToPath, pathToFileURL } from 'node:url';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { ConfigError, loadMigrateConfig } from '../config';
import { safeErrorLabel } from '../security/safe-error';
import { createDbClient, type DbSchema } from './client';

/** Absolute path of the drizzle-kit migration folder (`apps/api/drizzle`). */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Applies all pending migrations with node-postgres. Safe to run again. */
export async function runMigrations(db: NodePgDatabase<DbSchema>): Promise<void> {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

async function main(): Promise<void> {
  let config;
  try {
    config = loadMigrateConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
  const client = createDbClient(config, 1);
  try {
    await runMigrations(client.db);
    console.log(JSON.stringify({ level: 'info', msg: 'migrations applied' }));
  } finally {
    await client.close();
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    // The error class name and SQLSTATE only. Messages of database errors can hold SQL and values.
    console.error(
      JSON.stringify({ level: 'error', msg: `migration failed: ${safeErrorLabel(err)}` }),
    );
    process.exit(1);
  });
}
