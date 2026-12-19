import { z } from 'zod/mini';
import type { MigrationFile } from './files';

/**
 * One database connection: a node-postgres client taken from the pool, or a PGlite instance.
 * All statements of one run go through it, so the transaction and its lock hold for all of them.
 */
export interface SqlConnection {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

/**
 * Key of the advisory lock that serialises migration runs. The API, the worker, and the
 * one-shot `migrate` job can all start at the same moment. Only one of them migrates; the
 * others wait, then find nothing left to do. Other keys: 7_340_011 (group create) and
 * 7_340_012 (demo group).
 */
export const MIGRATION_LOCK_KEY = 7_340_013;

/**
 * Schema and table of the applied migrations. The names and columns are the ones of the
 * drizzle-orm migrator, so a database migrated by either tool reads the same.
 */
const MIGRATIONS_TABLE = '"drizzle"."__drizzle_migrations"';

interface AppliedMigration {
  id: number;
  hash: string;
  createdAt: number;
}

/** What a run did, or what a status check found. */
export interface MigrationReport {
  /** Tags of the migrations that the database had before the run, in order. */
  applied: string[];
  /** Tags applied by this run (status checks: the ones that a run would apply). */
  pending: string[];
  /** Findings that do not stop the run but that the operator should fix. Safe to log. */
  warnings: string[];
}

/**
 * The database and the migration files disagree. Nothing was changed. The message names
 * migration tags and counts only, never SQL or data, so it is safe to log.
 */
export class MigrationStateError extends Error {
  override name = 'MigrationStateError';
}

/**
 * Compares the migrations table with the files. The table must be an exact prefix of the
 * files: the same hash and `when`, in the same order. The rest of the files are pending.
 *
 * | Finding | Meaning |
 * |---|---|
 * | More rows than files | The database was migrated by a newer release. Running older code on it could corrupt it. |
 * | Another hash at a position | A migration file was edited after a database applied it, or two branches made the same number. |
 */
function planMigrations(
  files: readonly MigrationFile[],
  applied: readonly AppliedMigration[],
): MigrationFile[] {
  if (applied.length > files.length) {
    throw new MigrationStateError(
      `The database has ${applied.length} migrations, this release knows ${files.length}. ` +
        'It was migrated by a newer release. Run that release or a newer one; ' +
        'to go back, restore the backup taken before the upgrade.',
    );
  }
  for (const [i, row] of applied.entries()) {
    const file = files[i]!;
    if (row.hash !== file.hash || row.createdAt !== file.when) {
      throw new MigrationStateError(
        `Migration ${i + 1} of the database is not ${file.tag} of this release. ` +
          'A migration file was changed after it was applied. Restore the file as it was released.',
      );
    }
  }
  return files.slice(applied.length);
}

const PresentRow = z.object({ present: z.boolean() });
const AppliedRow = z.object({
  id: z.union([z.number(), z.string()]),
  hash: z.string(),
  created_at: z.nullable(z.string()),
});
const CollationRow = z.object({ collate: z.nullable(z.string()), version: z.number() });
const ProviderRow = z.object({ provider: z.string() });

async function tableExists(conn: SqlConnection): Promise<boolean> {
  const { rows } = await conn.query(
    `select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  );
  return PresentRow.parse(rows[0]).present;
}

async function readApplied(conn: SqlConnection): Promise<AppliedMigration[]> {
  if (!(await tableExists(conn))) return [];
  const { rows } = await conn.query(
    `select id, hash, created_at::text as created_at from ${MIGRATIONS_TABLE} order by id`,
  );
  return rows
    .map((raw) => AppliedRow.parse(raw))
    .map((r) => ({
      id: Number(r.id),
      hash: r.hash,
      createdAt: Number(r.created_at),
    }));
}

/** Locale providers whose sort order never changes with an OS or C library update. */
const STABLE_COLLATIONS = new Set(['c', 'posix', 'c.utf8', 'c.utf-8', 'ucs_basic']);

/**
 * Warns when the database sorts text with the C library of the OS (glibc). An OS update can
 * change that order, and every text index then needs a rebuild. The `builtin` provider
 * (Postgres 17 and later) and the C locale never change.
 */
async function collationWarnings(conn: SqlConnection): Promise<string[]> {
  const { rows } = await conn.query(
    `select datcollate as collate,
            (select setting from pg_settings where name = 'server_version_num')::int as version
       from pg_database where datname = current_database()`,
  );
  if (rows[0] === undefined) return [];
  const row = CollationRow.parse(rows[0]);
  let provider = 'c';
  if (row.version >= 150000) {
    const p = await conn.query(
      `select datlocprovider::text as provider from pg_database where datname = current_database()`,
    );
    provider = ProviderRow.parse(p.rows[0]).provider;
  }
  // 'b' is builtin, 'i' is ICU (versioned by Postgres), 'c' is the C library of the OS.
  if (provider !== 'c') return [];
  if (row.collate === null || STABLE_COLLATIONS.has(row.collate.toLowerCase())) return [];
  return [
    'The database sorts text with the OS C library. An OS or image update can then corrupt ' +
      'text indexes. See "Postgres locale" in deploy/README.md.',
  ];
}

/**
 * Applies the pending migrations in one transaction under the migration lock. Either every
 * pending migration is applied, or none is. The check of the applied rows runs inside the lock
 * too, so a database that a newer release migrated is never touched.
 */
export async function applyMigrations(
  conn: SqlConnection,
  files: readonly MigrationFile[],
): Promise<MigrationReport> {
  await conn.query('begin');
  try {
    await conn.query(`select pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`);
    await conn.query('create schema if not exists "drizzle"');
    await conn.query(
      `create table if not exists ${MIGRATIONS_TABLE} (id serial primary key, hash text not null, created_at bigint)`,
    );
    const applied = await readApplied(conn);
    const pending = planMigrations(files, applied);
    for (const file of pending) {
      for (const statement of file.statements) await conn.query(statement);
      await conn.query(`insert into ${MIGRATIONS_TABLE} (hash, created_at) values ($1, $2)`, [
        file.hash,
        file.when,
      ]);
    }
    const warnings = await collationWarnings(conn);
    await conn.query('commit');
    return {
      applied: files.slice(0, applied.length).map((f) => f.tag),
      pending: pending.map((f) => f.tag),
      warnings,
    };
  } catch (err) {
    await conn.query('rollback');
    throw err;
  }
}

/** Reads the state without changing anything. Throws `MigrationStateError` like a run would. */
export async function migrationStatus(
  conn: SqlConnection,
  files: readonly MigrationFile[],
): Promise<MigrationReport> {
  const applied = await readApplied(conn);
  const pending = planMigrations(files, applied);
  return {
    applied: files.slice(0, applied.length).map((f) => f.tag),
    pending: pending.map((f) => f.tag),
    warnings: await collationWarnings(conn),
  };
}
