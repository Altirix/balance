import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BalanceDb } from '../src/db/store';

/* Reads of key ranges with a limit or in reverse order (0.6 performance); the rows must not change. */

let db: BalanceDb;

beforeEach(async () => {
  db = new BalanceDb(`v06-store-limit-${Math.random()}`);
  await db.meta.bulkPut(Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, value: i })));
});
afterEach(() => {
  db.close();
});

const keysOf = (rows: { key: string }[]) => rows.map((r) => r.key);

describe('a limited read', () => {
  it('gives the first rows of a range in key order', async () => {
    const rows = await db.meta.select('key', IDBKeyRange.bound('k2', 'k9'), { limit: 3 });

    expect(keysOf(rows)).toEqual(['k2', 'k3', 'k4']);
  });

  it('gives the first keys of a range', async () => {
    const keys = await db.meta.keys('key', IDBKeyRange.lowerBound('k6', true), { limit: 2 });

    expect(keys).toEqual(['k7', 'k8']);
  });

  it('gives no rows for a limit of 0', async () => {
    expect(await db.meta.select('key', null, { limit: 0 })).toEqual([]);
  });

  it('keeps the limit in reverse order, and over several ranges', async () => {
    const last = await db.meta.select('key', null, { reverse: true, limit: 2 });
    const ranges = ['k8', 'k1', 'k5'].map((k) => IDBKeyRange.only(k));
    const some = await db.meta.select('key', ranges, { limit: 2 });

    expect(keysOf(last)).toEqual(['k9', 'k8']);
    expect(keysOf(some)).toEqual(['k8', 'k1']);
    expect(await db.meta.last('key', IDBKeyRange.upperBound('k5'))).toMatchObject({ key: 'k5' });
  });

  it('counts and deletes the rows of the ranges only', async () => {
    const ranges = [IDBKeyRange.bound('k0', 'k2'), IDBKeyRange.only('k7')];

    expect(await db.meta.count('key', ranges)).toBe(4);
    expect(await db.meta.deleteWhere('key', ranges)).toBe(4);
    expect(await db.meta.count()).toBe(6);
  });
});
