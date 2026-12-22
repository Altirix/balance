import { everyExpense, computeBalances, project } from '@balance/core';
import { newId, type ClientEvent } from '@balance/schema';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from '../../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveGroupId } from '../../src/db/identity';
import { BalanceDb, getDb } from '../../src/db/store';
import { loadState } from '../../src/group/local';
import { en } from '../../src/i18n/en';
import { CONFLICT_NOTICES_VISIBLE } from '../../src/sync/constants';
import { loadSyncNotices } from '../../src/sync/notices';
import { SyncNotices } from '../../src/app/SyncNotices';
import { resetAll } from '../helpers';
import {
  anyEvent,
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
let c: Device | undefined;

beforeEach(async () => {
  await resetAll();
  w = makeWorld();
  useServer(w.server);
  c = undefined;
});

afterEach(() => {
  stopEngines();
  vi.unstubAllGlobals();
  b?.db.close();
  c?.db.close();
});

function editDinner(device: Device, author: string, amount: number, base = 1, title = 'Dinner') {
  return expenseEvent(w, {
    type: 'expense.updated',
    id: w.dinner,
    author,
    device: device.deviceId,
    base,
    payer: w.ana,
    other: w.ben,
    amount,
    title,
  });
}

/** A is the app's own database, so the banner renders it. B is a second device. */
async function twoDevices(): Promise<void> {
  const shared = getDb();
  a = await makeDevice(w, w.ana, 'device-a', shared);
  await setActiveGroupId(w.groupId, shared);
  b = await makeDevice(w, w.ben, 'device-b');
}

function renderBanner() {
  return render(
    <MemoryRouter>
      <SyncNotices />
    </MemoryRouter>,
  );
}

async function syncAll(...devices: Device[]): Promise<void> {
  for (let round = 0; round < 2; round++) {
    for (const d of devices) expect(await engineFor(w, d).syncNow()).toBe('done');
  }
}

describe('conflict notice (D07, flow l)', () => {
  it('the later push wins; the replaced device gets both versions, the winner a short notice', async () => {
    await twoDevices();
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
      expect.objectContaining({ kind: 'won', title: 'Dinner', author: 'Ana', otherAuthor: 'Ben' }),
    ]);
    const onB = await loadSyncNotices(b.db, w.groupId);
    expect(onB.conflicts).toEqual([
      expect.objectContaining({ kind: 'lost', title: 'Dinner', author: 'Ana', otherAuthor: 'Ben' }),
    ]);
    // Exactly what was lost, field by field: now and the other version.
    expect(onB.conflicts[0]?.rows).toContainEqual({
      label: en.common.amount,
      now: '£\u202f64.00',
      after: '£\u202f62.00',
    });

    renderBanner();
    const text = en.syncNotices.wonTitle('Ben', 'Dinner');
    expect(await screen.findByText(text)).toBeVisible();
    // The winner sees both versions only on request, in a sheet (board ExpenseDetailConflictBoth).
    expect(screen.queryByRole('table')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.syncNotices.seeBoth }));
    const sheet = await screen.findByRole('dialog', { name: en.common.bothVersions });
    expect(
      within(sheet).getByRole('table', { name: en.syncNotices.versionsCaption('Dinner') }),
    ).toBeVisible();
    // Nothing of mine was replaced: Keep shown only.
    expect(
      within(sheet).queryByRole('button', { name: en.syncNotices.useMineLabel('Dinner') }),
    ).toBeNull();
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.close }));
    await userEvent.click(screen.getByRole('button', { name: en.syncNotices.okLabel('Dinner') }));
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]);
  });

  it('the replaced device restores the other version; it syncs and both devices converge', async () => {
    await twoDevices();
    // A pushes first, so A's change is the one that is replaced.
    await queue(a.db, editDinner(a, w.ana, 6400, 1, 'Supper'));
    await queue(b.db, editDinner(b, w.ben, 6200));
    await syncAll(a, b, a);

    renderBanner();
    const notice = await screen.findByText(en.syncNotices.lostTitle('Ben', 'Dinner'));
    const item = notice.closest('li') as HTMLElement;
    await userEvent.click(within(item).getByRole('button', { name: en.syncNotices.seeBoth }));
    const sheet = await screen.findByRole('dialog', { name: en.common.bothVersions });
    const table = within(sheet).getByRole('table');
    expect(within(table).getByText('Supper')).toBeVisible();
    expect(within(table).getByText('£ 64.00')).toBeVisible();
    await userEvent.click(
      within(sheet).getByRole('button', { name: en.syncNotices.useMineLabel('Dinner') }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(
      within(dialog).getByRole('button', { name: en.activity.undo.confirmOther }),
    );
    await waitFor(async () => expect((await outbox(a.db)).length).toBe(1));
    await waitFor(() => expect(screen.queryByText(/after you/)).toBeNull());

    await syncAll(a, b);
    const last = w.server.log.at(-1);
    expect(last).toMatchObject({ type: 'entity.rolled_back', conflict: false });
    const server = project(w.server.log, w.groupId);
    expect(server.expenses[w.dinner]?.data).toMatchObject({ title: 'Supper', amount: 6400 });
    for (const d of [a, b]) {
      expect(await log(d.db, w.groupId)).toEqual(w.server.log);
      expect(await loadState(w.groupId, d.db)).toEqual(server);
    }
    // The restore is not a new conflict, and B's "your version is shown" is no longer true.
    for (const d of [a, b]) expect((await loadSyncNotices(d.db, w.groupId)).conflicts).toEqual([]);
    expect([...computeBalances(everyExpense(server)).values()].reduce((x, y) => x + y, 0)).toBe(0);
  });

  it('OK closes the notice for good; an unseen notice survives a reload', async () => {
    await twoDevices();
    await queue(a.db, editDinner(a, w.ana, 6400));
    await queue(b.db, editDinner(b, w.ben, 6200));
    // A pushes first: A's change is replaced, B's wins.
    await syncAll(a, b);
    const name = b.name;
    b.db.close();
    b = { ...b, db: new BalanceDb(name) };
    expect((await loadSyncNotices(b.db, w.groupId)).conflicts).toEqual([
      expect.objectContaining({ kind: 'won' }),
    ]);

    renderBanner();
    await userEvent.click(
      await screen.findByRole('button', { name: en.syncNotices.okLabel('Dinner') }),
    );
    await waitFor(async () =>
      expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]),
    );
    // Keeping is no change: nothing is queued, and the seen state stays on this device.
    expect(await outbox(a.db)).toEqual([]);
    expect((await loadSyncNotices(b.db, w.groupId)).conflicts).toHaveLength(1);
  });

  it('a conflict that changed nothing, or one between two other devices, shows no notice', async () => {
    await twoDevices();
    c = await makeDevice(w, w.chloe, 'device-c');
    await queue(a.db, editDinner(a, w.ana, 6400));
    await queue(b.db, editDinner(b, w.ben, 6400));
    await syncAll(a, b, c);
    expect(w.server.log.at(-1)?.conflict).toBe(true);
    for (const d of [a, b, c]) {
      expect((await loadSyncNotices(d.db, w.groupId)).conflicts).toEqual([]);
      // Settled after the pull: the row is kept as seen, so the banner reads nothing.
      expect(await d.db.conflicts.toArray()).toEqual([expect.objectContaining({ seen: 1 })]);
    }

    await queue(a.db, editDinner(a, w.ana, 7000, 3));
    await queue(b.db, editDinner(b, w.ben, 7100, 3));
    await syncAll(a, b, c);
    expect((await loadSyncNotices(c.db, w.groupId)).conflicts).toEqual([]);
    expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toHaveLength(1);
    expect((await loadSyncNotices(b.db, w.groupId)).conflicts).toHaveLength(1);
  });

  it('an edit after a delete: the editor can restore the expense with its change', async () => {
    await twoDevices();
    await queue(
      b.db,
      anyEvent(w, {
        type: 'expense.deleted',
        entityType: 'expense',
        entityId: w.dinner,
        author: w.ben,
        device: b.deviceId,
        base: 1,
        payload: {},
      }),
    );
    await queue(a.db, editDinner(a, w.ana, 6400, 1, 'Supper'));
    await syncAll(b, a, b);
    expect((await loadSyncNotices(b.db, w.groupId)).conflicts).toEqual([]);

    renderBanner();
    expect(await screen.findByText(en.syncNotices.editedDeleted('Ben', 'Supper'))).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: en.syncNotices.restoreDeletedLabel('Supper') }),
    );
    await waitFor(async () =>
      expect((await outbox(a.db)).map((r) => r.event.type)).toEqual(['expense.restored']),
    );
    await syncAll(a, b);
    const server = project(w.server.log, w.groupId);
    expect(server.expenses[w.dinner]).toMatchObject({
      deleted: false,
      data: expect.objectContaining({ title: 'Supper', amount: 6400 }),
    });
    expect(await loadState(w.groupId, b.db)).toEqual(server);
  });

  it('many conflicts: the banner shows a few, then a "more" line; one tap closes all', async () => {
    await twoDevices();
    const ids: string[] = [];
    for (let i = 0; i < CONFLICT_NOTICES_VISIBLE + 2; i++) {
      const id = newId();
      ids.push(id);
      const created = expenseEvent(w, {
        type: 'expense.created',
        id,
        author: w.ana,
        device: a.deviceId,
        base: 0,
        payer: w.ana,
        other: w.ben,
        amount: 1000,
        title: `Lunch ${i}`,
      });
      w.server.pushDirect([created]);
    }
    await syncAll(a, b);
    for (const id of ids) {
      const edit = (d: Device, author: string, amount: number): ClientEvent =>
        expenseEvent(w, {
          type: 'expense.updated',
          id,
          author,
          device: d.deviceId,
          base: 1,
          payer: w.ana,
          other: w.ben,
          amount,
          title: 'Lunch',
        });
      await queue(a.db, edit(a, w.ana, 2000));
      await queue(b.db, edit(b, w.ben, 3000));
    }
    await syncAll(a, b);
    renderBanner();
    expect(await screen.findByText(en.syncNotices.moreConflicts(2))).toBeVisible();
    expect(screen.getAllByText(en.syncNotices.lostTitle('Ben', 'Lunch'))).toHaveLength(
      CONFLICT_NOTICES_VISIBLE,
    );
    await userEvent.click(screen.getByRole('button', { name: en.syncNotices.dismissAll }));
    await waitFor(async () =>
      expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]),
    );
  });
});

describe('rejected changes', () => {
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

    renderBanner();
    expect(await screen.findByText(new RegExp(en.syncNotices.rejected('Taxi')))).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: en.syncNotices.discardLabel('Taxi') }),
    );
    await vi.waitFor(async () => expect(await outbox(a.db)).toEqual([]));
  });

  it.each(['RATE_MISMATCH', 'RATE_UNAVAILABLE'] as const)(
    'an expense refused with %s shows the rate message in the banner',
    async (code) => {
      const shared = getDb();
      a = await makeDevice(w, w.ana, 'device-a', shared);
      await setActiveGroupId(w.groupId, shared);
      const created = expenseEvent(w, {
        type: 'expense.created',
        id: newId(),
        base: 0,
        author: w.ana,
        device: a.deviceId,
        payer: w.ana,
        other: w.ben,
        amount: 1000,
        title: 'Museum',
      });
      w.server.rejectWhen = (e) => (e.id === created.id ? code : null);
      await queue(a.db, created);
      expect(await engineFor(w, a).syncNow()).toBe('done');

      renderBanner();
      expect(
        await screen.findByText(new RegExp(en.syncNotices.rejectedRate('Museum'))),
      ).toBeVisible();
      expect(
        screen.getByText(
          /The rate for this date is not ready on the server\. Try again later, or enter your own rate\./,
        ),
      ).toBeVisible();
    },
  );

  it('an edit of a payment deleted on another device: one clear notice for the entry', async () => {
    await twoDevices();
    const id = newId();
    const settle = (d: Device, author: string, base: number, amount: number) =>
      anyEvent(w, {
        type: base === 0 ? 'settlement.created' : 'settlement.updated',
        entityType: 'settlement',
        entityId: id,
        author,
        device: d.deviceId,
        base,
        payload: {
          from_member_id: w.ben,
          to_member_id: w.ana,
          amount,
          currency: 'GBP',
          rate: '1',
          base_amount: amount,
          settled_date: '2026-01-06',
          method: 'manual',
          note: null,
        },
      });
    w.server.pushDirect([settle(b, w.ben, 0, 1000)]);
    await syncAll(a, b);
    await queue(
      b.db,
      anyEvent(w, {
        type: 'settlement.deleted',
        entityType: 'settlement',
        entityId: id,
        author: w.ben,
        device: b.deviceId,
        base: 1,
        payload: {},
      }),
    );
    // A edits twice while offline; both edits depend on the deleted payment.
    await queue(a.db, settle(a, w.ana, 1, 1500));
    await queue(a.db, settle(a, w.ana, 2, 1700));
    await syncAll(b, a);
    const rows = await outbox(a.db);
    expect(rows.map((r) => [r.state, r.error_code])).toEqual([
      ['rejected', 'ENTITY_DELETED'],
      ['rejected', 'ENTITY_DELETED'],
    ]);
    const notices = await loadSyncNotices(a.db, w.groupId);
    expect(notices.rejected).toHaveLength(1);
    expect(notices.rejected[0]?.ids).toHaveLength(2);

    renderBanner();
    expect(
      await screen.findByText(new RegExp(en.syncNotices.rejectedDeleted(en.syncNotices.aPayment))),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: en.syncNotices.discardLabel(en.syncNotices.aPayment) }),
    );
    await vi.waitFor(async () => expect(await outbox(a.db)).toEqual([]));
    expect(await loadState(w.groupId, a.db)).toEqual(project(w.server.log, w.groupId));
  });
});
