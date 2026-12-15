import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '@balance/schema';
import {
  attachmentObjects,
  createFoldingStateLoader,
  createObjectStorage,
  StorageError,
  type ObjectStorage,
} from '@balance/api/store';
import { createAttachmentGc } from '../src/attachments/gc';
import { createWorker } from '../src/worker';
import {
  createBill,
  openTestDb,
  postedExpenses,
  seedGroup,
  type TestDb,
  type TestGroup,
} from './helpers';

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
}, 60_000);

afterEach(async () => {
  await t.client.close();
});

const NOW = new Date('2027-03-01T12:00:00Z');
const HOUR = 3_600_000;

/** One attachment file: a ledger row aged `ageHours`, and its object in `storage`. */
async function upload(g: TestGroup, storage: ObjectStorage, ageHours: number): Promise<string> {
  const id = newId();
  await t.db.insert(attachmentObjects).values({
    groupId: g.groupId,
    attachmentId: id,
    bytes: 3,
    sha256: new Uint8Array(32),
    mime: 'image/webp',
    width: 10,
    height: 10,
    createdAt: new Date(NOW.getTime() - ageHours * HOUR),
  });
  await storage.put(`${g.groupId}/${id}`, new Uint8Array([1, 2, 3]), 'image/webp');
  return id;
}

const ids = async () =>
  (await t.db.select({ id: attachmentObjects.attachmentId }).from(attachmentObjects))
    .map((r) => r.id)
    .sort();

function gc(storage: () => Promise<ObjectStorage>, extra = {}) {
  const lines: string[] = [];
  const job = createAttachmentGc({
    db: t.db,
    storage,
    graceSeconds: 86_400,
    batchSize: 2,
    maxBatches: 10,
    log: (_at, msg) => lines.push(msg),
    ...extra,
  });
  return { job, lines };
}

describe('orphan attachment clean up in the worker', () => {
  it('deletes orphans older than the grace time and keeps young files', async () => {
    const g = await seedGroup(t.db);
    const storage = await createObjectStorage({ driver: 'memory' });
    const old = await upload(g, storage, 30);
    const young = await upload(g, storage, 2);
    const { job, lines } = gc(async () => storage);
    const report = await job.run(NOW);
    expect(report).toMatchObject({ batches: 1, deleted: 1, failed: 0, failure: null });
    expect(await ids()).toEqual([young]);
    expect(await storage.head(`${g.groupId}/${old}`)).toBeNull();
    expect(await storage.head(`${g.groupId}/${young}`)).not.toBeNull();
    expect(lines).toEqual(['attachment clean up: 1 files deleted']);
  });

  it('calls again while a full batch was deleted, and stops at a short one', async () => {
    const g = await seedGroup(t.db);
    const storage = await createObjectStorage({ driver: 'memory' });
    // Five orphans, batches of two: calls delete 2, 2, 1.
    for (let i = 0; i < 5; i++) await upload(g, storage, 30 + i);
    const { job } = gc(async () => storage);
    const report = await job.run(NOW);
    expect(report).toMatchObject({ batches: 3, deleted: 5, failure: null });
    expect(await ids()).toEqual([]);
    // Nothing left: one call, nothing deleted.
    expect(await job.run(NOW)).toMatchObject({ batches: 1, deleted: 0 });
  });

  it('stops at the most calls of one run and leaves the rest to the next tick', async () => {
    const g = await seedGroup(t.db);
    const storage = await createObjectStorage({ driver: 'memory' });
    for (let i = 0; i < 6; i++) await upload(g, storage, 30 + i);
    const { job } = gc(async () => storage, { maxBatches: 2 });
    expect(await job.run(NOW)).toMatchObject({ batches: 2, deleted: 4 });
    expect(await ids()).toHaveLength(2);
    // A full batch may mean more, so it asks once more and finds nothing.
    expect(await job.run(NOW)).toMatchObject({ batches: 2, deleted: 2 });
  });

  it('logs a code when the store cannot be opened, and opens it again on the next run', async () => {
    const g = await seedGroup(t.db);
    const storage = await createObjectStorage({ driver: 'memory' });
    await upload(g, storage, 30);
    let opens = 0;
    const { job, lines } = gc(async () => {
      opens += 1;
      if (opens === 1) throw new StorageError('secret-host.example refused', 503);
      return storage;
    });
    const down = await job.run(NOW);
    expect(down).toMatchObject({ batches: 0, deleted: 0, failure: 'StorageError' });
    expect(await ids()).toHaveLength(1);
    expect(lines).toEqual(['attachment clean up failed: StorageError']);
    expect(lines.join()).not.toContain('secret-host');
    expect(await job.run(NOW)).toMatchObject({ deleted: 1, failure: null });
    expect(opens).toBe(2);
    // Opened once more only after a failure: a good store is kept.
    await job.run(NOW);
    expect(opens).toBe(2);
  });

  it('counts objects that could not be deleted, by number only', async () => {
    const g = await seedGroup(t.db);
    const memory = await createObjectStorage({ driver: 'memory' });
    await upload(g, memory, 30);
    const broken: ObjectStorage = {
      ...memory,
      delete: async () => {
        throw new StorageError('bucket-name secret path');
      },
    };
    const { job, lines } = gc(async () => broken);
    expect(await job.run(NOW)).toMatchObject({ deleted: 1, failed: 1, failure: null });
    expect(lines).toEqual([
      'attachment clean up: 1 files deleted',
      'attachment clean up: 1 objects not deleted (STORAGE_ERROR)',
    ]);
  });

  it('a failing clean up never blocks the bill tick, and the heartbeat still runs', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const { job } = gc(async () => {
      throw new StorageError('down');
    });
    const beats: string[] = [];
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => new Date('2027-01-15T12:00:00Z'),
      log: () => undefined,
      jobs: [{ name: 'attachment clean up', ...job }],
      onTick: (_report, at) => {
        beats.push(at.toISOString());
      },
    });
    const report = await worker.tick();
    expect(report?.posted).toBe(1);
    expect(beats).toEqual(['2027-01-15T12:00:00.000Z']);
    expect(await postedExpenses(t.db, g.groupId)).toHaveLength(1);
  });

  it('a clean up that throws is contained by the worker loop', async () => {
    const g = await seedGroup(t.db);
    await createBill(t.db, g, { anchor: '2027-01-15' });
    const lines: string[] = [];
    const worker = createWorker({
      db: t.db,
      loader: createFoldingStateLoader(),
      batchSize: 10,
      intervalMs: 60_000,
      now: () => new Date('2027-01-15T12:00:00Z'),
      log: (_at, msg) => lines.push(msg),
      jobs: [
        {
          name: 'attachment clean up',
          run: async () => {
            throw new TypeError('contains a secret');
          },
        },
      ],
    });
    expect((await worker.tick())?.posted).toBe(1);
    expect(lines).toContain('attachment clean up failed: TypeError');
    expect(lines.join()).not.toContain('secret');
  });
});
