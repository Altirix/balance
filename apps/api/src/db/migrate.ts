import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { ConfigError, loadMigrateConfig } from '../config';
import { safeErrorLabel } from '../security/safe-error';
import { MigrationFolderError, readMigrationFolder } from './migrations/files';
import {
  applyMigrations,
  migrationStatus,
  MigrationStateError,
  type MigrationReport,
  type SqlConnection,
} from './migrations/runner';

export { MigrationFolderError } from './migrations/files';
export {
  MIGRATION_LOCK_KEY,
  MigrationStateError,
  type MigrationReport,
  type SqlConnection,
} from './migrations/runner';

/** Absolute path of the drizzle-kit migration folder (`apps/api/drizzle`). */
export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/**
 * Applies all pending migrations on one connection (a PGlite instance in tests). Safe to run
 * again and safe to run from several processes at once. Refuses, and changes nothing, when the
 * database was migrated by a newer release or a released migration file was edited.
 */
export async function migrateConnection(
  conn: SqlConnection,
  folder = MIGRATIONS_FOLDER,
): Promise<MigrationReport> {
  return applyMigrations(conn, readMigrationFolder(folder));
}

/** Applies all pending migrations with a connection of the node-postgres pool. */
export async function runMigrations(pool: pg.Pool): Promise<MigrationReport> {
  const client = await pool.connect();
  try {
    return await migrateConnection(client);
  } finally {
    client.release();
  }
}

/**
 * Safe log text for an error. A migration error keeps its message: it is written for the
 * operator and holds tags and counts only. Any other error gives `safeErrorLabel`.
 */
export function migrationErrorLabel(err: unknown): string {
  if (err instanceof MigrationStateError || err instanceof MigrationFolderError) {
    return `${err.name}: ${err.message}`;
  }
  // The error class name and SQLSTATE only. Messages of database errors can hold SQL and values.
  return safeErrorLabel(err);
}

/** Logs the outcome of a run or a status check as JSON lines. */
export function logMigrationReport(
  report: MigrationReport,
  log: (level: 'info' | 'warn', msg: string) => void,
  verb: 'applied' | 'pending',
): void {
  const list = report.pending.length === 0 ? 'none' : report.pending.join(', ');
  log('info', `migrations: ${report.applied.length} were present, ${verb}: ${list}`);
  for (const warning of report.warnings) log('warn', warning);
}

const USAGE = 'Usage: migrate.ts [--status]';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--status')) {
    console.error(USAGE);
    process.exit(2);
  }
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
  const log = (level: 'info' | 'warn', msg: string) => console.log(JSON.stringify({ level, msg }));
  const client = new pg.Client({ connectionString: config.databaseUrl });
  await client.connect();
  try {
    if (args[0] === '--status') {
      const report = await migrationStatus(client, readMigrationFolder(MIGRATIONS_FOLDER));
      logMigrationReport(report, log, 'pending');
      // 3 tells a script that a run would change the database.
      if (report.pending.length > 0) process.exitCode = 3;
    } else {
      logMigrationReport(await migrateConnection(client), log, 'applied');
      log('info', 'migrations applied');
    }
  } finally {
    await client.end();
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  main().catch((err: unknown) => {
    console.error(
      JSON.stringify({ level: 'error', msg: `migration failed: ${migrationErrorLabel(err)}` }),
    );
    process.exit(1);
  });
}
