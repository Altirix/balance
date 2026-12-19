import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { ConfigError, loadMigrateConfig } from '../config';
import { safeErrorLabel } from '../security/safe-error';
import {
  applyMigrations,
  MigrationFolderError,
  migrationStatus,
  MigrationStateError,
  readMigrationFolder,
  type MigrationReport,
  type SqlConnection,
} from './migrations/runner';

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Safe to repeat and to run from several processes at once. */
export async function migrateConnection(
  conn: SqlConnection,
  folder = MIGRATIONS_FOLDER,
): Promise<MigrationReport> {
  return applyMigrations(conn, readMigrationFolder(folder));
}

export async function runMigrations(pool: pg.Pool): Promise<MigrationReport> {
  const client = await pool.connect();
  try {
    return await migrateConnection(client);
  } finally {
    client.release();
  }
}

/** Safe log text: a migration error's own message (tags and counts), else `safeErrorLabel`. */
export function migrationErrorLabel(err: unknown): string {
  if (err instanceof MigrationStateError || err instanceof MigrationFolderError) {
    return `${err.name}: ${err.message}`;
  }
  return safeErrorLabel(err);
}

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
