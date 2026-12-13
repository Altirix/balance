import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MIGRATIONS_FOLDER } from '../../src/db/migrate';
import type { SqlConnection } from '../../src/db/migrations/runner';

interface Journal {
  entries: { idx: number; tag: string; when: number }[];
}

/** Path of the journal in a migration folder. */
export function journalPath(folder: string): string {
  return join(folder, 'meta', '_journal.json');
}

/** Reads the journal of a migration folder. */
export function readJournal(folder: string): Journal {
  return JSON.parse(readFileSync(journalPath(folder), 'utf8')) as Journal;
}

/** Writes the journal of a migration folder. */
export function writeJournal(folder: string, journal: Journal): void {
  writeFileSync(journalPath(folder), JSON.stringify(journal, null, 2));
}

/** A copy of the real migration folder in a temporary folder. Call `remove` when done. */
export function copyMigrations(): { folder: string; remove: () => void } {
  const folder = mkdtempSync(join(tmpdir(), 'balance-migrations-'));
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  return { folder, remove: () => rmSync(folder, { recursive: true, force: true }) };
}

/**
 * Cuts a copied migration folder down to its first `count` migrations: the folder as an older
 * release shipped it.
 */
export function keepFirstMigrations(folder: string, count: number): void {
  const journal = readJournal(folder);
  for (const entry of journal.entries.slice(count)) rmSync(join(folder, `${entry.tag}.sql`));
  writeJournal(folder, { ...journal, entries: journal.entries.slice(0, count) });
}

/** Number of migrations of the real folder. */
export function migrationCount(): number {
  return readJournal(MIGRATIONS_FOLDER).entries.length;
}

/**
 * Text form of the public schema: columns, constraints, indexes, and triggers, sorted. Two
 * databases with the same text have the same schema for the app.
 */
export async function schemaSnapshot(conn: SqlConnection): Promise<string[]> {
  const queries = [
    `select format('column %s.%s %s %s default %s', table_name, column_name,
                     case when data_type = 'USER-DEFINED' then udt_name else data_type end,
                     is_nullable, coalesce(column_default, '-')) as line
         from information_schema.columns where table_schema = 'public'`,
    `select format('constraint %s.%s %s', c.conrelid::regclass, c.conname,
                     pg_get_constraintdef(c.oid)) as line
         from pg_constraint c join pg_namespace n on n.oid = c.connamespace
        where n.nspname = 'public'`,
    `select 'index ' || indexdef as line from pg_indexes where schemaname = 'public'`,
    `select format('trigger %s.%s %s', tgrelid::regclass, tgname, pg_get_triggerdef(t.oid)) as line
         from pg_trigger t where not tgisinternal`,
  ];
  const lines: string[] = [];
  // One query at a time: a node-postgres client runs one query at a time.
  for (const text of queries) {
    const { rows } = await conn.query(text);
    for (const row of rows as { line: string }[]) lines.push(row.line);
  }
  return lines.sort();
}
