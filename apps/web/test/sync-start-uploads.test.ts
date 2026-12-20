import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveGroupId } from '../src/db/identity';
import { getDb } from '../src/db/store';
import { addPhoto } from '../src/features/attachments/photos';
import { asPhotoRow } from '../src/features/attachments/photos';
import { startSync } from '../src/sync/runtime';
import { fakePrepared, pendingExpense } from './attachments-support';
import { resetAll } from './helpers';
import { type WithDan, world } from './world';

let g: WithDan;
let stop: () => void = () => {};

beforeEach(async () => {
  g = await world().member('Dan', { joined: '2025-10-15' }).save();
  // Every request fails, so no pull ends and the after-pull hook never runs.
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
});
afterEach(async () => {
  stop();
  stop = () => {};
  vi.unstubAllGlobals();
  await resetAll();
});

describe('startSync and the photo queue', () => {
  it('resets a photo left uploading when sync starts, before any pull (on any screen)', async () => {
    const db = getDb();
    await db.groups.put({
      group_id: g.groupId,
      token: 'T'.repeat(21) + 'A',
      name: 'Flat',
      base_currency: 'EUR',
      selected_member_id: g.ana,
      cursor_seq: 0,
    });
    await setActiveGroupId(g.groupId, db);
    const expenseId = await pendingExpense(g);
    const prepared = await fakePrepared();
    const photo = await addPhoto(
      { groupId: g.groupId, memberId: g.ana, ownerType: 'expense', ownerId: expenseId },
      new Blob(['x']),
      { draft: false, prepare: async () => prepared },
    );
    // A closed tab left the photo in `uploading`.
    await db.attachments.update(photo.id, { state: 'uploading' });

    stop = startSync(db, { lockMode: 'lease' });

    await vi.waitFor(async () =>
      expect(asPhotoRow(await db.attachments.get(photo.id))?.state).toBe('queued'),
    );
  });
});
