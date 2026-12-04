import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveGroupId } from '../../src/db/identity';
import { getDb } from '../../src/db/schema';
import { en } from '../../src/i18n/en';
import { loadSyncNotices } from '../../src/sync/notices';
import { SyncNotices } from '../../src/sync/SyncNotices';
import { resetAll } from '../helpers';
import {
  engineFor,
  expenseEvent,
  log,
  makeDevice,
  makeWorld,
  outbox,
  queue,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

let w: World;
let a: Device;
let b: Device;

beforeEach(async () => {
  await resetAll();
  w = makeWorld();
  useServer(w.server);
});

afterEach(() => {
  stopEngines();
  vi.unstubAllGlobals();
  b?.db.close();
});

function editDinner(device: Device, author: string, amount: number) {
  return expenseEvent(w, {
    type: 'expense.updated',
    id: w.dinner,
    author,
    device: device.deviceId,
    base: 1,
    payer: w.ana,
    other: w.ben,
    amount,
  });
}

describe('conflict (D07, flow l)', () => {
  it('two devices edit the same expense offline: the later push gets the flag and both see a notice', async () => {
    // Device A is the app's own database, so the banner can render it.
    const shared = getDb();
    a = await makeDevice(w, w.ana, 'device-a', shared);
    await setActiveGroupId(w.groupId, shared);
    b = await makeDevice(w, w.ben, 'device-b');

    await queue(b.db, editDinner(b, w.ben, 6200));
    await queue(a.db, editDinner(a, w.ana, 6400));

    expect(await engineFor(w, b).syncNow()).toBe('done');
    expect(await engineFor(w, a).syncNow()).toBe('done');
    expect(await engineFor(w, b).syncNow()).toBe('done');

    const [benEdit, anaEdit] = w.server.log.slice(-2);
    expect(benEdit).toMatchObject({ entity_version: 2, conflict: false });
    expect(anaEdit).toMatchObject({ entity_version: 3, conflict: true });
    expect(await log(a.db, w.groupId)).toEqual(w.server.log);
    expect(await log(b.db, w.groupId)).toEqual(w.server.log);
    expect(await outbox(a.db)).toEqual([]);

    const onA = await loadSyncNotices(a.db, w.groupId);
    expect(onA.conflicts).toEqual([
      expect.objectContaining({
        kind: 'own-wins',
        title: 'Dinner',
        author: 'Ana',
        previousAuthor: 'Ben',
      }),
    ]);
    const onB = await loadSyncNotices(b.db, w.groupId);
    expect(onB.conflicts).toEqual([
      expect.objectContaining({ kind: 'theirs-after-you', title: 'Dinner', author: 'Ana' }),
    ]);

    render(<SyncNotices />);
    const text = en.syncNotices.ownWins('Ben', 'Dinner');
    expect(await screen.findByText(text)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.syncNotices.ok }));
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]);
  });

  it('a rejected change shows in the banner until the member discards it', async () => {
    const shared = getDb();
    a = await makeDevice(w, w.ana, 'device-a', shared);
    await setActiveGroupId(w.groupId, shared);
    const bad = expenseEvent(w, {
      type: 'expense.updated',
      id: w.ben, // a member ID is no expense: UNKNOWN_ENTITY
      author: w.ana,
      device: a.deviceId,
      base: 1,
      payer: w.ana,
      other: w.ben,
      amount: 100,
      title: 'Taxi',
    });
    await queue(a.db, bad);
    expect(await engineFor(w, a).syncNow()).toBe('done');

    render(<SyncNotices />);
    expect(await screen.findByText(new RegExp(en.syncNotices.rejected('Taxi')))).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: en.syncNotices.discardLabel('Taxi') }),
    );
    await vi.waitFor(async () => expect(await outbox(a.db)).toEqual([]));
  });
});
