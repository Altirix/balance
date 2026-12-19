import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate as drizzleMigrate } from 'drizzle-orm/pglite/migrator';
import { afterEach, describe, expect, it } from 'vitest';
import { migrateConnection, MIGRATIONS_FOLDER } from '../../src/db/migrate';
import { MigrationFolderError, readMigrationFolder } from '../../src/db/migrations/runner';
import { migrationStatus, MigrationStateError } from '../../src/db/migrations/runner';
import {
  copyMigrations,
  keepFirstMigrations,
  migrationCount,
  readJournal,
  schemaSnapshot,
  writeJournal,
} from './migration-helpers';

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

async function freshDb(): Promise<PGlite> {
  const client = new PGlite();
  cleanups.push(() => client.close());
  return client;
}

function scratchFolder(): string {
  const copy = copyMigrations();
  cleanups.push(copy.remove);
  return copy.folder;
}

async function appliedCount(client: PGlite): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    'select count(*)::int as n from drizzle.__drizzle_migrations',
  );
  return rows[0]!.n;
}

describe('migration folder rules', () => {
  it('accepts the real folder', () => {
    const files = readMigrationFolder(MIGRATIONS_FOLDER);
    expect(files.length).toBe(migrationCount());
    expect(files.map((f) => f.idx)).toEqual(files.map((_, i) => i));
  });

  it('refuses a "when" that is not later than the one before', () => {
    const folder = scratchFolder();
    const journal = readJournal(folder);
    journal.entries[3]!.when = journal.entries[2]!.when;
    writeJournal(folder, journal);
    expect(() => readMigrationFolder(folder)).toThrow(/0003_.*"when" must be later/);
  });

  it('refuses a gap in the numbers', () => {
    const folder = scratchFolder();
    const journal = readJournal(folder);
    journal.entries.splice(2, 1);
    writeJournal(folder, journal);
    expect(() => readMigrationFolder(folder)).toThrow(MigrationFolderError);
  });

  it('refuses a SQL file that is not in the journal', () => {
    const folder = scratchFolder();
    writeFileSync(join(folder, '9999_stray.sql'), 'select 1;');
    expect(() => readMigrationFolder(folder)).toThrow(/Not in the journal: 9999_stray.sql/);
  });

  it('refuses a journal entry with no file', () => {
    const folder = scratchFolder();
    const journal = readJournal(folder);
    const last = journal.entries.at(-1)!;
    journal.entries.push({ ...last, idx: last.idx + 1, tag: '9999_missing', when: last.when + 1 });
    writeJournal(folder, journal);
    expect(() => readMigrationFolder(folder)).toThrow(MigrationFolderError);
  });
});

describe('migration runner', () => {
  it('applies every migration once, and nothing on the next run', async () => {
    const client = await freshDb();
    const first = await migrateConnection(client);
    expect(first.applied).toEqual([]);
    expect(first.pending).toHaveLength(migrationCount());
    const second = await migrateConnection(client);
    expect(second.pending).toEqual([]);
    expect(second.applied).toHaveLength(migrationCount());
    expect(await appliedCount(client)).toBe(migrationCount());
  });

  it('reports the status without changing the database', async () => {
    const client = await freshDb();
    const before = await migrationStatus(client, readMigrationFolder(MIGRATIONS_FOLDER));
    expect(before.pending).toHaveLength(migrationCount());
    const { rows } = await client.query<{ present: boolean }>(
      `select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
    );
    expect(rows[0]!.present).toBe(false);
  });

  it('refuses a database that a newer release migrated, and changes nothing', async () => {
    const client = await freshDb();
    await migrateConnection(client);
    await client.query(
      `insert into drizzle.__drizzle_migrations (hash, created_at) values ('from-the-future', 9999999999999)`,
    );
    const before = await schemaSnapshot(client);
    await expect(migrateConnection(client)).rejects.toThrow(MigrationStateError);
    await expect(migrateConnection(client)).rejects.toThrow(/migrated by a newer release/);
    expect(await schemaSnapshot(client)).toEqual(before);
  });

  it('refuses a migration file that was edited after it was applied', async () => {
    const client = await freshDb();
    await migrateConnection(client);
    const folder = scratchFolder();
    const path = join(folder, `${readJournal(folder).entries[2]!.tag}.sql`);
    writeFileSync(path, `${readFileSync(path, 'utf8')}\n-- an edit`);
    await expect(migrateConnection(client, folder)).rejects.toThrow(/Migration 3 of the database/);
  });

  it('rolls back every pending migration when one of them fails', async () => {
    const client = await freshDb();
    const folder = scratchFolder();
    const journal = readJournal(folder);
    const broken = journal.entries.at(-1)!;
    writeFileSync(join(folder, `${broken.tag}.sql`), 'select * from no_such_table;');
    await expect(migrateConnection(client, folder)).rejects.toThrow();
    const { rows } = await client.query<{ n: number }>(
      `select count(*)::int as n from information_schema.tables where table_schema = 'public'`,
    );
    expect(rows[0]!.n).toBe(0);
  });

  it('accepts a database that the drizzle-orm migrator made', async () => {
    // Databases migrated before this runner existed used drizzle-orm. They must read as current.
    const client = await freshDb();
    const folder = scratchFolder();
    keepFirstMigrations(folder, migrationCount() - 1);
    await drizzleMigrate(drizzle(client), { migrationsFolder: folder });
    const report = await migrateConnection(client);
    expect(report.applied).toHaveLength(migrationCount() - 1);
    expect(report.pending).toHaveLength(1);
  });
});

describe('upgrade from every earlier release', () => {
  // One test for each earlier count, so each one gets the whole time limit of a test.
  let expected: Promise<string[]> | undefined;
  const freshSchema = (): Promise<string[]> =>
    (expected ??= (async () => {
      const fresh = await freshDb();
      await migrateConnection(fresh);
      return schemaSnapshot(fresh);
    })());

  it.each(Array.from({ length: migrationCount() - 1 }, (_, i) => i + 1))(
    'gives the same schema as a fresh database, from %i migrations',
    async (count) => {
      const want = await freshSchema();
      const folder = scratchFolder();
      keepFirstMigrations(folder, count);
      const client = await freshDb();
      await migrateConnection(client, folder);
      const report = await migrateConnection(client);
      expect(report.applied).toHaveLength(count);
      expect(await schemaSnapshot(client)).toEqual(want);
    },
  );

  it('keeps the rows written before the upgrade', async () => {
    // 10 migrations (0000 to 0009) is the first release that ran on a real server. The rows
    // below use the schema of that release, so this stays true when later migrations come.
    const client = await freshDb();
    const folder = scratchFolder();
    keepFirstMigrations(folder, 10);
    await migrateConnection(client, folder);
    const groupId = '0193d3b0-0000-7000-8000-000000000001';
    await client.query(
      `insert into groups (id, token_hash, name, base_currency, time_zone)
       values ($1, decode(repeat('ab', 32), 'hex'), 'Flat 3', 'GBP', 'Europe/London')`,
      [groupId],
    );
    await client.query(
      `insert into devices (group_id, device_id, first_seen, last_seen)
       values ($1, 'device-test-1', '2026-12-01', '2026-12-02')`,
      [groupId],
    );
    await migrateConnection(client);
    const { rows } = await client.query<{ base_currency: string; devices: number }>(
      `select base_currency, (select count(*)::int from devices) as devices from groups`,
    );
    expect(rows).toEqual([{ base_currency: 'GBP', devices: 1 }]);
  });
});
