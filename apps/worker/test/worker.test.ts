import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFoldingStateLoader } from '@balance/api/store';
import { silentLog } from '../src/log';
import { createWorker, heartbeatFile } from '../src/worker';
import { createBill, openTestDb, postedExpenses, seedGroup, type TestDb } from './helpers';

let t: TestDb;
let dir: string;

beforeEach(async () => {
  t = await openTestDb();
  dir = await mkdtemp(join(tmpdir(), 'balance-worker-'));
}, 60_000);

afterEach(async () => {
  await t.client.close();
  await rm(dir, { recursive: true, force: true });
});

describe('worker loop', () => {
  it('ticks with the injected clock, writes the heartbeat, and stops cleanly', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const health = join(dir, 'alive');
    let clock = new Date('2027-01-10T10:00:00Z');
    const beat = heartbeatFile(health);
    const ticks: Date[] = [];
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => clock,
      log: silentLog,
      onTick: async (report, at) => {
        ticks.push(at);
        await beat(report, at);
      },
    });
    const first = await worker.tick();
    expect(first?.posted).toBe(0);
    expect((await readFile(health, 'utf8')).trim()).toBe('2027-01-10T10:00:00.000Z');

    clock = new Date('2027-01-15T10:00:00Z');
    // Two calls while one runs share that tick.
    const [a, b] = await Promise.all([worker.tick(), worker.tick()]);
    expect(a).toBe(b);
    expect(a?.posted).toBe(1);
    expect(await postedExpenses(t.db, g.groupId)).toHaveLength(1);

    worker.start();
    await worker.stop();
    const after = ticks.length;
    // No tick after stop.
    await new Promise((r) => setTimeout(r, 50));
    expect(ticks.length).toBe(after);
  });

  it('reports a failed tick without throwing and writes no heartbeat', async () => {
    const health = join(dir, 'alive');
    await t.client.close();
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => new Date('2027-01-10T10:00:00Z'),
      log: silentLog,
      onTick: heartbeatFile(health),
    });
    expect(await worker.tick()).toBeNull();
    await expect(readFile(health, 'utf8')).rejects.toThrow();
    t = await openTestDb();
  }, 60_000);
});
