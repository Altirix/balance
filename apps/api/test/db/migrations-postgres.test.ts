import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { migrateConnection, runMigrations } from '../../src/db/migrate';
import {
  copyMigrations,
  keepFirstMigrations,
  migrationCount,
  schemaSnapshot,
} from './migration-helpers';

/**
 * The same checks as `migrations.test.ts`, on a real Postgres server, plus the ones that need
 * several connections. Set BALANCE_TEST_POSTGRES_URL to a role that may create databases, for
 * example `postgres://postgres:postgres@localhost:5432/postgres`. CI runs them on each
 * supported major version. Without the variable they are skipped.
 */
const adminUrl = process.env.BALANCE_TEST_POSTGRES_URL;

const created: string[] = [];

async function withAdmin<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

/** Makes an empty scratch database and returns its URL. */
async function scratchDatabase(): Promise<string> {
  const name = `balance_migrate_${randomBytes(6).toString('hex')}`;
  await withAdmin((c) => c.query(`create database ${name}`));
  created.push(name);
  const url = new URL(adminUrl!);
  url.pathname = `/${name}`;
  return url.toString();
}

async function withClient<T>(url: string, run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

afterAll(async () => {
  if (adminUrl === undefined) return;
  await withAdmin(async (c) => {
    for (const name of created) await c.query(`drop database if exists ${name} with (force)`);
  });
});

describe.skipIf(adminUrl === undefined)('migrations on a real Postgres server', () => {
  it('starts for a role that may create nothing, once the migrations are applied', async () => {
    const url = await scratchDatabase();
    await withClient(url, async (client) => {
      await migrateConnection(client);
      const role = `reader_${randomBytes(6).toString('hex')}`;
      await client.query(`create role ${role}`);
      try {
        await client.query(`grant usage on schema drizzle to ${role}`);
        await client.query(`grant select on drizzle.__drizzle_migrations to ${role}`);
        await client.query(`set role ${role}`);
        expect((await migrateConnection(client)).pending).toEqual([]);
      } finally {
        await client.query('reset role');
        await client.query(`drop owned by ${role}`);
        await client.query(`drop role ${role}`);
      }
    });
  });

  it('lets one of many processes that start at once migrate, and the rest wait', async () => {
    const url = await scratchDatabase();
    const pools = Array.from({ length: 6 }, () => new pg.Pool({ connectionString: url, max: 1 }));
    try {
      const reports = await Promise.all(pools.map((pool) => runMigrations(pool)));
      const migrated = reports.filter((r) => r.pending.length > 0);
      expect(migrated).toHaveLength(1);
      expect(migrated[0]!.pending).toHaveLength(migrationCount());
      const { rows } = await pools[0]!.query<{ n: number }>(
        'select count(*)::int as n from drizzle.__drizzle_migrations',
      );
      expect(rows[0]!.n).toBe(migrationCount());
    } finally {
      await Promise.all(pools.map((pool) => pool.end()));
    }
  });

  it('gives the same schema from each earlier migration count as from scratch', async () => {
    const expected = await withClient(await scratchDatabase(), async (c) => {
      await migrateConnection(c);
      return schemaSnapshot(c);
    });
    for (let count = 1; count < migrationCount(); count++) {
      const copy = copyMigrations();
      try {
        keepFirstMigrations(copy.folder, count);
        const actual = await withClient(await scratchDatabase(), async (c) => {
          await migrateConnection(c, copy.folder);
          await migrateConnection(c);
          return schemaSnapshot(c);
        });
        expect(actual, `from ${count}`).toEqual(expected);
      } finally {
        copy.remove();
      }
    }
  });
});
