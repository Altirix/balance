import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newId } from '@balance/schema';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { setActiveGroupId } from '../src/db/identity';
import { getDb, type BalanceDb } from '../src/db/store';
import { saveLastCurrency, loadLastCurrency } from '../src/features/currency/last';
import { formatPlannedDate } from '../src/features/retention/planned-date';
import { DELETED_NOTICE_KEY, deleteGroup, forgetDeletedGroup } from '../src/group/deleted';
import { en } from '../src/i18n/en';
import { LOCK_NAME_PREFIX } from '../src/sync/constants';
import { activeEngine } from '../src/state/sync-status';
import { startSync } from '../src/sync/runtime';
import { resetAll, expectHeading } from './helpers';
import { FakeStream, until } from './sync/fake-stream';
import {
  engineFor,
  expenseEvent,
  makeDevice,
  makeWorld,
  queue,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './sync/support';

const d = en.groupDelete;
const GONE = { status: 410, code: 'group_deleted' } as const;

let w: World;

beforeEach(async () => {
  await resetAll();
  window.localStorage.clear();
  w = makeWorld();
  useServer(w.server);
});

afterEach(() => {
  vi.restoreAllMocks();
  stopEngines();
  vi.unstubAllGlobals();
});

/** Puts data of the group in every local store that holds group data. */
async function fill(db: BalanceDb, groupId: string): Promise<void> {
  await db.attachments.put({
    id: 'a1',
    group_id: groupId,
    owner_id: 'e1',
    state: 'local',
    data: null,
  });
  await db.blobs.put({
    attachment_id: 'a1',
    group_id: groupId,
    state: 'queued',
    blob: new Blob([new Uint8Array([1])]),
  });
  await db.meta.put({ key: `${LOCK_NAME_PREFIX}${groupId}`, value: { owner: 'x', expires: 1 } });
  saveLastCurrency(groupId, 'EUR');
}

/** Expects that nothing of the group is left on the device, and the notice waits. */
async function expectGone(db: BalanceDb, groupId: string): Promise<void> {
  expect(await db.groups.get(groupId)).toBeUndefined();
  const ofGroup = (rows: { group_id: string }[]) => rows.filter((r) => r.group_id === groupId);
  expect(ofGroup(await db.events.toArray())).toHaveLength(0);
  expect(ofGroup(await db.outbox.toArray())).toHaveLength(0);
  expect(await db.attachments.count('group_id', groupId)).toBe(0);
  expect(await db.blobs.count('group_id', groupId)).toBe(0);
  expect(await db.conflicts.count('group_id', groupId)).toBe(0);
  expect(await db.meta.get(`${LOCK_NAME_PREFIX}${groupId}`)).toBeUndefined();
  expect(loadLastCurrency(groupId)).toBeNull();
  expect((await db.meta.get(DELETED_NOTICE_KEY))?.value).toBe(true);
}

function pendingExpense(dev: Device) {
  return expenseEvent(w, {
    type: 'expense.created',
    id: newId(),
    author: dev.memberId,
    device: dev.deviceId,
    base: 0,
    payer: dev.memberId,
    other: w.ana,
    amount: 900,
    title: 'Taxi',
  });
}

describe('a 410 group_deleted removes the group from the device', () => {
  it('on a pull', async () => {
    const dev = await makeDevice(w, w.ben, 'device-b');
    await fill(dev.db, w.groupId);
    w.server.mode = GONE;
    const engine = engineFor(w, dev);
    expect(await engine.syncNow('manual')).toBe('deleted');
    expect(engine.status.get().deleted).toBe(true);
    await expectGone(dev.db, w.groupId);
  });

  it('reports a clean-up that fails, and the sync still ends as deleted', async () => {
    const dev = await makeDevice(w, w.ben, 'device-b');
    await fill(dev.db, w.groupId);
    w.server.mode = GONE;
    const reported = vi.spyOn(globalThis, 'reportError').mockImplementation(() => undefined);
    // IndexedDB fails to delete the group's photos (the browser storage is the edge).
    const remove = IDBObjectStore.prototype.delete;
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['delete']>
    ) {
      if (this.name === 'blobs') throw new DOMException('The write failed.', 'UnknownError');
      return remove.apply(this, args);
    });
    const engine = engineFor(w, dev);

    const outcome = await engine.syncNow('manual');

    expect(outcome).toBe('deleted');
    expect(engine.status.get().deleted).toBe(true);
    expect(reported.mock.calls.map(([error]) => (error as Error).name)).toEqual(['UnknownError']);
  });

  it('on a push of a device that was offline with a pending expense', async () => {
    const dev = await makeDevice(w, w.ben, 'device-b');
    await queue(dev.db, pendingExpense(dev));
    expect(await dev.db.outbox.count()).toBe(1);
    w.server.mode = GONE;
    const engine = engineFor(w, dev);
    expect(await engine.syncNow('online')).toBe('deleted');
    // Unsent changes: the data stays until the member removes it (T7).
    expect(await dev.db.groups.get(w.groupId)).toMatchObject({ deleted_held: true });
    expect(await dev.db.outbox.count()).toBe(1);
    expect(await dev.db.meta.get(DELETED_NOTICE_KEY)).toBeUndefined();
    expect(
      w.server.log.some((e) => e.type === 'expense.created' && e.payload.title === 'Taxi'),
    ).toBe(false);
  });

  it('when the stream is refused with 410', async () => {
    const dev = await makeDevice(w, w.ben, 'device-b');
    const stream = new FakeStream();
    const engine = engineFor(w, dev, { stream: stream.fn });
    engine.start();
    await until(() => engine.status.get().live);
    await engine.syncNow('manual');
    // Another device deletes the group: the server closes the stream; later calls get 410.
    w.server.mode = GONE;
    stream.script = [GONE];
    stream.current?.end();
    await until(() => engine.status.get().deleted);
    await until(async () => (await dev.db.groups.get(w.groupId)) === undefined);
    await expectGone(dev.db, w.groupId);
  });

  it('keeps every other group on the device', async () => {
    const db = getDb();
    await makeDevice(w, w.ben, 'device-b', db);
    const other = newId();
    await db.groups.put({
      group_id: other,
      token: 'D'.repeat(21) + 'A',
      name: 'Other',
      base_currency: 'EUR',
      selected_member_id: null,
      cursor_seq: 0,
    });
    saveLastCurrency(other, 'USD');
    w.server.mode = GONE;
    const dev: Device = { name: db.name, db, deviceId: 'device-b', memberId: w.ben };
    expect(await engineFor(w, dev).syncNow('manual')).toBe('deleted');
    expect(await db.groups.get(other)).toBeDefined();
    expect(loadLastCurrency(other)).toBe('USD');
  });
});

describe('a deleted group with unsent changes (T7)', () => {
  function renderAt(path: string) {
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    render(<App router={router} />);
    return router;
  }

  /** The shared database with an active group, member Ben, one unsent expense, and a 410. */
  async function held(unsent = 1): Promise<BalanceDb> {
    const db = getDb();
    const dev = await makeDevice(w, w.ben, 'device-b', db);
    await setActiveGroupId(w.groupId, db);
    await fill(db, w.groupId);
    for (let i = 0; i < unsent; i += 1) await queue(db, pendingExpense(dev));
    await forgetDeletedGroup(w.groupId, db);
    return db;
  }

  it('keeps the data, shows the count, and stops sync for the group', async () => {
    const db = await held(2);
    expect(await db.groups.get(w.groupId)).toMatchObject({ deleted_held: true });
    expect((await db.outbox.toArray()).filter((r) => r.group_id === w.groupId)).toHaveLength(2);
    expect(await db.attachments.count('group_id', w.groupId)).toBe(1);
    const requests = w.server.requests.length;
    const stop = startSync(db, { stream: null, target: null });
    await new Promise((r) => setTimeout(r, 50));
    expect(activeEngine.get()).toBeNull();
    // An engine would push the unsent rows and pull at once.
    expect(w.server.requests).toHaveLength(requests);
    stop();
    const router = renderAt('/group');
    await expectHeading({ name: d.deleted.title });
    expect(router.state.location.pathname).toBe('/deleted');
    expect(await screen.findByText(new RegExp(d.deleted.heldUnsent(2)))).toBeVisible();
  });

  it('exports a copy from the local data, and the remove button then wipes', async () => {
    const files: { name: string; blob: Blob }[] = [];
    let last: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
      last = b as Blob;
      return 'blob:test';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      files.push({ name: this.download, blob: last as Blob });
    });
    const db = await held(1);
    const user = userEvent.setup();
    renderAt('/deleted');
    await user.click(await screen.findByRole('button', { name: d.deleted.exportCopy }));
    expect(await screen.findByText(d.deleted.exported)).toBeVisible();
    expect(files).toHaveLength(1);
    expect(files[0]?.name).toMatch(/^flat-12-copy-\d{4}-\d{2}-\d{2}\.json$/);
    const text = await files[0]?.blob.text();
    expect(text).toContain('Taxi');
    expect(await db.groups.get(w.groupId)).toBeDefined();
    await user.click(screen.getByRole('button', { name: d.deleted.remove }));
    expect(await screen.findByRole('button', { name: en.common.ok })).toBeVisible();
    await expectGone(db, w.groupId);
    vi.restoreAllMocks();
  });

  it('wipes at once when nothing is unsent', async () => {
    const db = getDb();
    await makeDevice(w, w.ben, 'device-b', db);
    await fill(db, w.groupId);
    await forgetDeletedGroup(w.groupId, db);
    await expectGone(db, w.groupId);
  });
});

describe('deleteGroup', () => {
  /** A fetch that answers the delete route and records the body. */
  function deleteRoute(status: number, body: unknown, seen: unknown[] = []) {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(`/v1/groups/${w.groupId}/delete`)) {
        seen.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return w.server.fetch(input, init);
    });
    return seen;
  }

  it('sends the typed name and removes the local data after the server confirmed', async () => {
    const dev = await makeDevice(w, w.ana, 'device-a');
    await fill(dev.db, w.groupId);
    const seen = deleteRoute(200, { deleted: true });
    expect(await deleteGroup(w.groupId, 'flat 12', dev.db)).toBe('deleted');
    expect(seen).toEqual([{ confirm_name: 'flat 12' }]);
    await expectGone(dev.db, w.groupId);
  });

  it('treats 410 as done: another device deleted the group first', async () => {
    const dev = await makeDevice(w, w.ana, 'device-a');
    deleteRoute(410, { error: { code: 'group_deleted', message: 'x' } });
    expect(await deleteGroup(w.groupId, 'Flat 12', dev.db)).toBe('deleted');
    await expectGone(dev.db, w.groupId);
  });

  it('keeps everything when the server refuses or cannot be reached', async () => {
    const dev = await makeDevice(w, w.ana, 'device-a');
    deleteRoute(422, { error: { code: 'confirmation_mismatch', message: 'x' } });
    expect(await deleteGroup(w.groupId, 'Flat 13', dev.db)).toBe('mismatch');
    deleteRoute(429, { error: { code: 'rate_limited', message: 'x' } });
    expect(await deleteGroup(w.groupId, 'Flat 12', dev.db)).toBe('busy');
    deleteRoute(403, { error: { code: 'pin_required', message: 'x' } });
    expect(await deleteGroup(w.groupId, 'Flat 12', dev.db)).toBe('access');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(await deleteGroup(w.groupId, 'Flat 12', dev.db)).toBe('offline');
    expect(await dev.db.groups.get(w.groupId)).toBeDefined();
    expect(await dev.db.meta.get(DELETED_NOTICE_KEY)).toBeUndefined();
  });
});

describe('screens', () => {
  function renderAt(path: string) {
    const router = createMemoryRouter(routes, { initialEntries: [path] });
    render(<App router={router} />);
    return router;
  }

  /** The active group on the shared database, member Ana. */
  async function activeGroup(): Promise<BalanceDb> {
    const db = getDb();
    await makeDevice(w, w.ana, 'device-a', db);
    await setActiveGroupId(w.groupId, db);
    return db;
  }

  /** The "Delete group" button, once the group name is loaded and the button is enabled. */
  async function openButton(): Promise<HTMLElement> {
    const button = await screen.findByRole('button', {
      name: new RegExp(`^${en.common.deleteGroup}`),
    });
    await waitFor(() => expect(button).toBeEnabled());
    return button;
  }

  /** Routes the group read, keep, and delete calls; the rest goes to the sync fake server. */
  function api(opts: { planned?: string | null; deleteStatus?: number } = {}) {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://local').pathname;
      const reply = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });
      if (path === `/v1/groups/${w.groupId}`) {
        calls.push('read');
        return reply({
          id: w.groupId,
          name: 'Flat 12',
          base_currency: 'GBP',
          time_zone: 'Europe/London',
          head_seq: w.seed.length,
          pin_set: false,
          deletion_planned_on: opts.planned ?? null,
        });
      }
      if (path === `/v1/groups/${w.groupId}/keep`) {
        calls.push('keep');
        return reply({ deletion_planned_on: null });
      }
      if (path === `/v1/groups/${w.groupId}/delete`) {
        calls.push(`delete ${String(init?.body)}`);
        const status = opts.deleteStatus ?? 200;
        return status === 200
          ? reply({ deleted: true })
          : reply({ error: { code: 'confirmation_mismatch', message: 'x' } }, status);
      }
      return w.server.fetch(input, init);
    });
    return calls;
  }

  it('deletes from settings after the name is typed, then shows the deleted screen', async () => {
    const db = await activeGroup();
    const calls = api();
    const router = renderAt('/more');
    const user = userEvent.setup();
    await user.click(await openButton());
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByLabelText(en.common.groupName)).toHaveAttribute(
      'placeholder',
      d.confirm.placeholder('Flat 12'),
    );
    expect(screen.getAllByRole('link', { name: d.section.exportFirst }).length).toBeGreaterThan(0);
    const submit = screen.getByRole('button', { name: d.confirm.submit });
    const field = screen.getByLabelText(en.common.groupName);
    await user.type(field, 'Flat 1');
    expect(submit).toBeDisabled();
    await user.type(field, '2');
    expect(submit).toBeEnabled();
    await user.click(submit);
    await expectHeading({ name: d.deleted.title });
    expect(router.state.location.pathname).toBe('/deleted');
    expect(calls).toContain(`delete ${JSON.stringify({ confirm_name: 'Flat 12' })}`);
    expect(await db.groups.get(w.groupId)).toBeUndefined();
    await user.click(screen.getByRole('button', { name: en.common.ok }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
    expect(await db.meta.get(DELETED_NOTICE_KEY)).toBeUndefined();
  });

  it('shows the server refusal and keeps the group', async () => {
    const db = await activeGroup();
    api({ deleteStatus: 422 });
    renderAt('/more');
    const user = userEvent.setup();
    await user.click(await openButton());
    await user.type(await screen.findByLabelText(en.common.groupName), 'Flat 12');
    await user.click(screen.getByRole('button', { name: d.confirm.submit }));
    expect(await screen.findByRole('alert')).toHaveTextContent(d.errors.mismatch);
    expect(await db.groups.get(w.groupId)).toBeDefined();
  });

  it('a group screen goes to the deleted screen when the group vanished as deleted', async () => {
    const db = getDb();
    await db.meta.put({ key: DELETED_NOTICE_KEY, value: true });
    renderAt('/group');
    await expectHeading({ name: d.deleted.title });
  });

  it('shows the retention banner with the date, and "Keep group" hides it', async () => {
    await activeGroup();
    const calls = api({ planned: '2027-01-05' });
    renderAt('/group');
    const text = d.retention.body(formatPlannedDate('2027-01-05'));
    expect(await screen.findByText(text)).toBeVisible();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: d.retention.keep }));
    await waitFor(() => expect(screen.queryByText(text)).toBeNull());
    expect(calls).toContain('keep');
  });

  it('shows no banner when the server reports no date', async () => {
    await activeGroup();
    const calls = api({ planned: null });
    renderAt('/group');
    await waitFor(() => expect(calls).toContain('read'));
    expect(screen.queryByRole('button', { name: d.retention.keep })).toBeNull();
  });
});

describe('formatPlannedDate', () => {
  it('reads the date in UTC, so it never shifts by a day', () => {
    expect(formatPlannedDate('2027-01-05', 'en-GB')).toBe('5 January 2027');
    expect(formatPlannedDate('not a date', 'en-GB')).toBe('not a date');
  });
});
