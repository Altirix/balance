import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '@balance/schema';
import { appendEvents } from '../../src/db/event-store';
import { eventStorageBytes } from '../../src/security/quota';
import { safeErrorLabel } from '../../src/security/safe-error';
import { createFoldingStateLoader } from '../../src/sync/state-loader';
import { CREATOR, expenseEvent, memberAdded, openTestDb, seedGroup, type TestDb } from '../db/helpers';

let t: TestDb;
beforeAll(async () => {
  t = await openTestDb();
});
afterAll(async () => {
  await t.client.close();
});

async function eventsTableBytes(): Promise<number> {
  const r = await t.client.query<{ s: number }>(
    "select pg_total_relation_size('events')::int as s",
  );
  return r.rows[0]?.s ?? 0;
}

describe('storage accounting is close to real disk use (F18)', () => {
  /** Stores `count` events built by `make` and returns [estimated bytes, measured bytes]. */
  async function measure(
    count: number,
    make: (groupId: string, i: number) => ReturnType<typeof memberAdded>,
  ) {
    const loader = createFoldingStateLoader();
    const groupId = await seedGroup(t.db, loader);
    const before = await eventsTableBytes();
    let estimate = 0;
    for (let b = 0; b < count / 100; b += 1) {
      const batch = Array.from({ length: 100 }, (_, i) => make(groupId, b * 100 + i));
      const out = await appendEvents(t.db, groupId, batch, { loader });
      expect(out.accepted).toBe(true);
      estimate += batch.reduce((s, e) => s + eventStorageBytes(e.payload), 0);
    }
    return [estimate, (await eventsTableBytes()) - before] as const;
  }

  it('is within 25 percent for small events', async () => {
    const [estimate, real] = await measure(600, (g, i) => memberAdded(g, `Member ${i}`));
    expect(estimate / real).toBeGreaterThan(0.75);
    expect(estimate / real).toBeLessThan(1.25);
  });

  it('is within 25 percent for expense-sized events', async () => {
    const [estimate, real] = await measure(600, (g, i) =>
      expenseEvent(g, 'expense.created', {
        payers: [[CREATOR, 1000 + i]],
        shares: [[CREATOR, 1000 + i]],
        title: `Groceries ${i}`,
      }),
    );
    expect(estimate / real).toBeGreaterThan(0.75);
    expect(estimate / real).toBeLessThan(1.25);
  });

  it('depends only on the payload, so the counter never drifts and never goes down', () => {
    const p = { a: 'x'.repeat(100) };
    expect(eventStorageBytes(p)).toBe(eventStorageBytes({ ...p }));
    expect(eventStorageBytes({ a: 'x'.repeat(101) })).toBeGreaterThanOrEqual(eventStorageBytes(p));
    expect(eventStorageBytes(p)).toBeGreaterThan(Buffer.byteLength(JSON.stringify(p)));
    expect(newId()).toBeTruthy();
  });
});

describe('safe error labels (F17)', () => {
  it('holds the class name and the SQLSTATE only, never the message', () => {
    const driver = Object.assign(new Error('duplicate key value (secret-value)'), {
      name: 'error',
      code: '23505',
    });
    const wrapped = Object.assign(new Error('Failed query: insert into t values ($1) -- secret'), {
      name: 'DrizzleQueryError',
      cause: driver,
    });
    expect(safeErrorLabel(wrapped)).toBe('DrizzleQueryError 23505');
    expect(safeErrorLabel(new TypeError('secret'))).toBe('TypeError');
    expect(safeErrorLabel('secret string')).toBe('Error');
    expect(safeErrorLabel(Object.assign(new Error('x'), { name: 'bad name\nwith lines' }))).toBe(
      'Error',
    );
    // A code that is not a SQLSTATE is not logged.
    expect(safeErrorLabel(Object.assign(new Error('x'), { code: 'ECONNREFUSED at 10.0.0.1' }))).toBe(
      'Error',
    );
  });
});
