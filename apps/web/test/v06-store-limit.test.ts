import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BalanceDb } from '../src/db/schema';

/* Limited reads of one key range use one request (0.6 performance); the rows must not change. */

let db: BalanceDb;

beforeEach(async () => {
  db = new BalanceDb(`v06-store-limit-${Math.random()}`);
  await db.meta.bulkPut(Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, value: i })));
});
afterEach(() => {
  db.close();
});

describe('a limited read', () => {
  it('gives the first rows of a range in key order', async () => {
    const rows = await db.meta.where('key').between('k2', 'k9').limit(3).toArray();

    expect(rows.map((r) => r.key)).toEqual(['k2', 'k3', 'k4']);
  });

  it('gives the first keys of a range', async () => {
    const keys = await db.meta.where('key').above('k6').limit(2).primaryKeys();

    expect(keys).toEqual(['k7', 'k8']);
  });

  it('gives no rows for a limit of 0, and counts within the limit', async () => {
    expect(await db.meta.toCollection().limit(0).toArray()).toEqual([]);
    expect(await db.meta.toCollection().limit(4).count()).toBe(4);
  });

  it('keeps the limit with a filter or in reverse order', async () => {
    const odd = await db.meta
      .toCollection()
      .filter((r) => Number(r.value) % 2 === 1)
      .limit(2)
      .toArray();
    const last = await db.meta.toCollection().reverse().limit(2).toArray();

    expect(odd.map((r) => r.key)).toEqual(['k1', 'k3']);
    expect(last.map((r) => r.key)).toEqual(['k9', 'k8']);
  });
});
