import { beforeEach, describe, expect, it } from 'vitest';
import { project, type ProjectionState } from '@balance/core';
import { ClientEvent, newId, type StoredEvent } from '@balance/schema';
import type { Hono } from 'hono';
import { CREATOR, DEVICE, openTestDb, type TestDb } from './helpers';
import {
  createGroup,
  expectRateLimited,
  limitsWith,
  makeApp,
  pull,
  push,
  type Group,
} from '../security/helpers';

/** Fable review S1: a repeated `batch.rolled_back` rewrote every entity of the batch for free. */

const NOW = 1_800_000_000_000;
const IMPORTED = 3;

let t: TestDb;

beforeEach(async () => {
  t = await openTestDb();
});

/** An app whose import commit budget of each group is `max` units, with no refill. */
function appWithCommitBudget(max: number): Hono {
  return makeApp(t, limitsWith({ batchCommitEventsPerGroup: { max, windowSeconds: 3600 } }), {
    now: () => NOW,
  });
}

function ev(
  g: Group,
  entityId: string,
  type: string,
  payload: object,
  o: { batchId?: string; baseVersion?: number } = {},
): ClientEvent {
  return ClientEvent.parse({
    id: newId(),
    group_id: g.id,
    entity_id: entityId,
    base_version: o.baseVersion ?? 0,
    author_kind: 'member',
    author_member_id: CREATOR,
    device_id: DEVICE,
    batch_id: o.batchId ?? null,
    client_ts: '2026-01-01T10:00:00.000Z',
    schema_version: 1,
    type,
    entity_type: type === 'import.committed' ? 'batch' : type.split('.')[0],
    payload,
  });
}

function importedMember(g: Group, id: string, batchId: string): ClientEvent {
  const periods = [{ join_date: '2026-01-01', leave_date: null }];
  return ev(g, id, 'member.added', { name: 'Imported', periods, payment_handles: [] }, { batchId });
}

function rollback(g: Group, batchId: string, baseVersion: number): ClientEvent {
  return ev(g, batchId, 'batch.rolled_back', { target_batch_id: batchId }, { baseVersion });
}

/** Imports `IMPORTED` members in one committed batch. Returns the batch and member IDs. */
async function importMembers(app: Hono, g: Group): Promise<{ batchId: string; ids: string[] }> {
  const batchId = newId();
  const ids = Array.from({ length: IMPORTED }, () => newId());
  const commit = ev(
    g,
    batchId,
    'import.committed',
    { source: 'splitwise', file_sha256: 'a'.repeat(64), event_count: IMPORTED },
    { batchId },
  );
  const res = await push(app, g, [...ids.map((id) => importedMember(g, id, batchId)), commit]);
  expect(res.status).toBe(200);
  return { batchId, ids };
}

async function stateOf(app: Hono, g: Group): Promise<ProjectionState> {
  const res = await pull(app, g);
  const body = (await res.json()) as { events: StoredEvent[] };
  return project(body.events);
}

describe('batch.rolled_back of a committed batch (Fable review S1)', () => {
  it('refuses a rollback that only repeats the last one, and stores nothing', async () => {
    const app = appWithCommitBudget(100);
    const g = await createGroup(app);
    const { batchId, ids } = await importMembers(app, g);
    expect((await push(app, g, [rollback(g, batchId, 1)])).status).toBe(200);
    const before = await stateOf(app, g);

    const res = await push(app, g, [rollback(g, batchId, 2)]);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { results: { status: string; code: string | null }[] };
    expect(body.results[0]).toMatchObject({ status: 'invalid', code: 'BATCH_INVALID' });
    const after = await stateOf(app, g);
    expect(after.lastSeq).toBe(before.lastSeq);
    for (const id of ids) expect(after.members[id]?.version).toBe(2);
  });

  it('takes a rollback again once an entity of the batch is back', async () => {
    const app = appWithCommitBudget(100);
    const g = await createGroup(app);
    const { batchId, ids } = await importMembers(app, g);
    expect((await push(app, g, [rollback(g, batchId, 1)])).status).toBe(200);
    const back = ev(g, ids[0] ?? '', 'member.restored', {}, { baseVersion: 2 });
    expect((await push(app, g, [back])).status).toBe(200);

    expect((await push(app, g, [rollback(g, batchId, 2)])).status).toBe(200);
    const state = await stateOf(app, g);
    expect(ids.map((id) => state.members[id]?.archived)).toEqual([true, true, true]);
  });

  it('charges the rollback of a committed batch to the commit budget, one unit per entity', async () => {
    // The commit takes IMPORTED units; the rollback needs IMPORTED more.
    const app = appWithCommitBudget(IMPORTED);
    const g = await createGroup(app);
    const { batchId, ids } = await importMembers(app, g);
    await expectRateLimited(await push(app, g, [rollback(g, batchId, 1)]));
    const state = await stateOf(app, g);
    expect(ids.map((id) => state.members[id]?.archived)).toEqual([false, false, false]);
  });

  it('does not charge the close of an open batch', async () => {
    const app = appWithCommitBudget(1);
    const g = await createGroup(app);
    const batchId = newId();
    expect((await push(app, g, [importedMember(g, newId(), batchId)])).status).toBe(200);
    expect((await push(app, g, [rollback(g, batchId, 0)])).status).toBe(200);
  });
});
