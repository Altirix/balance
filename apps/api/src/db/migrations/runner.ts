import { isRecord } from '@balance/core';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod/mini';

/** One connection, so the transaction and its lock hold for a run. */
export interface SqlConnection {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

/** Other keys: 7_340_011 (group create) and 7_340_012 (demo group). */
const MIGRATION_LOCK_KEY = 7_340_013;

/** drizzle-orm's table, so either tool reads the same state. */
const MIGRATIONS_TABLE = '"drizzle"."__drizzle_migrations"';

interface AppliedMigration {
  id: number;
  hash: string;
  createdAt: number;
}

/** Safe to log. */
export interface MigrationReport {
  applied: string[];
  pending: string[];
  warnings: string[];
}

/** The message holds tags and counts only. */
export class MigrationStateError extends Error {
  override name = 'MigrationStateError';
}

/** The table must prefix the files: more rows is a newer release, another hash an edited file. */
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

const STABLE_COLLATIONS = new Set(['c', 'posix', 'c.utf8', 'c.utf-8', 'ucs_basic']);

/** An OS update of the C library can break text indexes. */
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

export async function applyMigrations(
  conn: SqlConnection,
  files: readonly MigrationFile[],
): Promise<MigrationReport> {
  await conn.query('begin');
  try {
    await conn.query(`select pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`);
    const applied = await readApplied(conn);
    const pending = planMigrations(files, applied);
    // With nothing to do it only reads: the app's database role may not create anything.
    if (pending.length > 0) {
      await conn.query('create schema if not exists "drizzle"');
      await conn.query(
        `create table if not exists ${MIGRATIONS_TABLE} (id serial primary key, hash text not null, created_at bigint)`,
      );
    }
    for (const file of pending) {
      for (const statement of file.statements) await conn.query(statement);
      await conn.query(`insert into ${MIGRATIONS_TABLE} (hash, created_at) values ($1, $2)`, [
        file.hash,
        file.when,
      ]);
    }
    const report = await reportOf(conn, files, applied.length, pending);
    await conn.query('commit');
    return report;
  } catch (err) {
    await conn.query('rollback');
    throw err;
  }
}

export async function migrationStatus(
  conn: SqlConnection,
  files: readonly MigrationFile[],
): Promise<MigrationReport> {
  const applied = await readApplied(conn);
  return reportOf(conn, files, applied.length, planMigrations(files, applied));
}

async function reportOf(
  conn: SqlConnection,
  files: readonly MigrationFile[],
  applied: number,
  pending: readonly MigrationFile[],
): Promise<MigrationReport> {
  return {
    applied: files.slice(0, applied).map((f) => f.tag),
    pending: pending.map((f) => f.tag),
    warnings: await collationWarnings(conn),
  };
}

const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

const TAG_PATTERN = /^(\d{4})_[a-z0-9_]+$/;

export interface MigrationFile {
  idx: number;
  tag: string;
  when: number;
  /** Hex SHA-256, exactly as drizzle-orm computes it. */
  hash: string;
  statements: string[];
}

export class MigrationFolderError extends Error {
  override name = 'MigrationFolderError';
}

/**
 * Same order on every database: gapless idx and tags, strictly growing `when` (drizzle-orm skips
 * older), files match the journal.
 */
export function readMigrationFolder(folder: string): MigrationFile[] {
  const journalPath = join(folder, 'meta', '_journal.json');
  if (!existsSync(journalPath)) {
    throw new MigrationFolderError(`No migration journal at ${journalPath}`);
  }
  const journal: unknown = JSON.parse(readFileSync(journalPath, 'utf8'));
  const list: unknown = isRecord(journal) ? journal.entries : undefined;
  const entries: unknown[] = Array.isArray(list) ? list : [];
  const files: MigrationFile[] = [];
  for (const [position, entry] of entries.entries()) {
    const { idx, tag, when } = isRecord(entry) ? entry : {};
    if (typeof tag !== 'string' || !TAG_PATTERN.test(tag)) {
      throw new MigrationFolderError(`Journal entry ${position} has an invalid tag`);
    }
    if (idx !== position || Number(tag.slice(0, 4)) !== position) {
      throw new MigrationFolderError(`${tag}: expected number ${position} in the journal order`);
    }
    if (typeof when !== 'number' || !Number.isSafeInteger(when)) {
      throw new MigrationFolderError(`${tag}: "when" must be an integer`);
    }
    const previous = files.at(-1);
    if (previous !== undefined && when <= previous.when) {
      throw new MigrationFolderError(
        `${tag}: "when" must be later than the one of ${previous.tag}. ` +
          'Regenerate the migration after you merge the newer ones.',
      );
    }
    const path = join(folder, `${tag}.sql`);
    if (!existsSync(path)) throw new MigrationFolderError(`${tag}: the file ${tag}.sql is missing`);
    const text = readFileSync(path, 'utf8');
    files.push({
      idx: position,
      tag,
      when,
      hash: createHash('sha256').update(text).digest('hex'),
      statements: text.split(STATEMENT_BREAKPOINT).filter((s) => s.trim() !== ''),
    });
  }
  const known = new Set(files.map((f) => `${f.tag}.sql`));
  const stray = readdirSync(folder).filter((name) => name.endsWith('.sql') && !known.has(name));
  if (stray.length > 0) {
    throw new MigrationFolderError(`Not in the journal: ${stray.sort().join(', ')}`);
  }
  return files;
}
