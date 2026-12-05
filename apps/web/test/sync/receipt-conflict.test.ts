import { ClientEvent, newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeConflict } from '../../src/sync/conflict-analysis';
import { buildEnvelope } from '../../src/group/envelope';
import { loadConfirmedState } from '../../src/group/local';
import { saveAssignments } from '../../src/features/receipt-assign/actions';
import { loadSyncNotices } from '../../src/sync/notices';
import { storePulledPage } from '../../src/sync/pull';
import { receiptPayload } from '../receipt-support';
import {
  engineFor,
  log,
  makeDevice,
  makeWorld,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

let w: World;
let a: Device;
let b: Device;
let expenseId: string;
let lines: Record<string, string>;

beforeEach(async () => {
  w = makeWorld();
  useServer(w.server);
  a = await makeDevice(w, w.ana, 'device-a');
  b = await makeDevice(w, w.ben, 'device-b');
  const built = receiptPayload({ payer: w.ana, date: '2026-01-05' });
  lines = built.lineIds;
  expenseId = newId();
  w.server.pushDirect([
    ClientEvent.parse({
      ...buildEnvelope(
        { groupId: w.groupId, deviceId: 'device-a', authorMemberId: w.ana },
        expenseId,
      ),
      type: 'expense.created',
      entity_type: 'expense',
      payload: built.payload,
    }),
  ]);
});

afterEach(() => {
  stopEngines();
  vi.unstubAllGlobals();
  a.db.close();
  b.db.close();
});

const tap = (d: Device, who: string, item: string) =>
  saveAssignments(
    { groupId: w.groupId, memberId: who },
    expenseId,
    [{ item_id: lines[item] as never, member_id: who as never, weight: 1 }],
    d.db,
  );

describe('items_assigned never makes a conflict notice (D07, M5-05)', () => {
  it('taps on the same line from two phones keep the flag off and leave no notice', async () => {
    expect(await engineFor(w, a).syncNow()).toBe('done');
    expect(await engineFor(w, b).syncNow()).toBe('done');
    // Both phones tap Pizza and each taps one more line, before they sync.
    await tap(a, w.ana, 'Pizza');
    await tap(a, w.ana, 'Beer');
    await tap(b, w.ben, 'Pizza');
    await tap(b, w.ben, 'Salad');
    for (let i = 0; i < 2; i++) {
      expect(await engineFor(w, a).syncNow()).toBe('done');
      expect(await engineFor(w, b).syncNow()).toBe('done');
    }
    const taps = w.server.log.filter((e) => e.type === 'expense.items_assigned');
    expect(taps).toHaveLength(4);
    expect(taps.map((e) => e.conflict)).toEqual([false, false, false, false]);
    expect(await a.db.conflicts.count()).toBe(0);
    expect(await b.db.conflicts.count()).toBe(0);
    expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]);
    expect((await loadSyncNotices(b.db, w.groupId)).conflicts).toEqual([]);
    expect(await log(a.db, w.groupId)).toEqual(w.server.log);
  });

  it('a stored tap with a conflict flag is ignored: no row, no analysis', async () => {
    await engineFor(w, a).syncNow();
    await engineFor(w, b).syncNow();
    await tap(b, w.ben, 'Pizza');
    await engineFor(w, b).syncNow();
    const stored = w.server.log.at(-1);
    if (stored === undefined) throw new Error('tap expected');
    expect(stored.type).toBe('expense.items_assigned');
    const forged = { ...stored, conflict: true };
    const cursor = (await a.db.groups.get(w.groupId))?.cursor_seq ?? 0;
    expect(cursor).toBe(stored.seq - 1);
    await storePulledPage(a.db, w.groupId, cursor, [forged]);
    expect(await a.db.conflicts.count()).toBe(0);
    const state = await loadConfirmedState(w.groupId, a.db);
    expect(analyzeConflict(state, [forged], forged, 'device-a')).toBeNull();
    expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]);
  });
});
