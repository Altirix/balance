import { isRecord } from '@balance/core';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Text drizzle-kit writes between two statements of one migration file. */
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

/** Name of a migration file without `.sql`: four digits, an underscore, then a slug. */
const TAG_PATTERN = /^(\d{4})_[a-z0-9_]+$/;

/** One migration file of the drizzle-kit folder, in journal order. */
export interface MigrationFile {
  /** Position in the journal, from 0. Equals the four digits of the tag. */
  idx: number;
  /** File name without `.sql`, for example `0003_recurring_bills`. */
  tag: string;
  /** `when` of the journal entry. Stored as `created_at` in the migrations table. */
  when: number;
  /** SHA-256 of the file in hex, exactly as drizzle-orm computes it. */
  hash: string;
  /** The statements of the file, split at the drizzle-kit breakpoints. */
  statements: string[];
}

/** The migration folder breaks a rule that keeps upgrades safe. The message names the file. */
export class MigrationFolderError extends Error {
  override name = 'MigrationFolderError';
}

/**
 * Reads and checks the drizzle-kit migration folder. These rules make the order of migrations
 * the same on every database, whatever branch or release it came from:
 *
 * | Rule | Why |
 * |---|---|
 * | `idx` runs 0, 1, 2 with no gap, and the tag starts with the same number | Order is the file order. |
 * | `when` grows strictly | The drizzle-orm migrator skips a file whose `when` is older than the last applied one. |
 * | Each `.sql` file is in the journal, and each entry has a file | A file outside the journal never runs. |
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
