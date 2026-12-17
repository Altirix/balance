import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFoldingStateLoader, silentLog } from '@balance/api/store';
import { createWorker, heartbeatFile } from '../src/worker';
import { createBill, openTestDb, postedExpenses, seedGroup, type TestDb } from './helpers';

let t: TestDb;
let dir: string;

beforeEach(async () => {
  t = await openTestDb();
  dir = await mkdtemp(join(tmpdir(), 'balance-worker-'));
}, 60_000);

afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

describe('worker loop', () => {
  it('ticks with the injected clock and writes the heartbeat', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const health = join(dir, 'alive');
    let clock = new Date('2027-01-10T10:00:00Z');
    const beat = heartbeatFile(health);
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => clock,
      log: silentLog,
      onTick: beat,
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
  });

  it('plans no further tick once stopped', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const ticks: Date[] = [];
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => new Date('2027-01-10T10:00:00Z'),
      log: silentLog,
      onTick: async (_report, at) => {
        ticks.push(at);
      },
    });
    worker.start();
    await vi.waitFor(() => expect(ticks).toHaveLength(1));

    await worker.stop();

    expect(vi.getTimerCount()).toBe(0);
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
