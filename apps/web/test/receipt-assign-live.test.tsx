import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { ClientEvent, newId, type ItemAssignmentChange, type ItemId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { setActiveGroupId } from '../src/db/identity';
import { getDb } from '../src/db/schema';
import { buildEnvelope } from '../src/group/envelope';
import { loadState } from '../src/group/local';
import { saveAssignments } from '../src/features/receipt-assign/actions';
import { en } from '../src/i18n/en';
import { loadSyncNotices } from '../src/sync/notices';
import { storePulledPage } from '../src/sync/pull';
import { resetAll, expectHeading } from './helpers';
import { receiptPayload } from './receipt-support';
import { FakeStream, until } from './sync/fake-stream';
import {
  engineFor,
  makeDevice,
  makeWorld,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './sync/support';

const s = en.receipt.assign;

let w: World;
let a: Device;
let b: Device;
let expenseId: string;
let ids: Record<string, string>;

beforeEach(async () => {
  await resetAll();
  w = makeWorld();
  useServer(w.server);
  // Ana's phone is the app database. Ben's phone is a second database.
  a = await makeDevice(w, w.ana, 'device-a', getDb());
  await setActiveGroupId(w.groupId, getDb());
  b = await makeDevice(w, w.ben, 'device-b');
  // Ana makes an open receipt and it reaches the server.
  const built = receiptPayload({ payer: w.ana, date: '2026-01-05' });
  ids = built.lineIds;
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
  await engineFor(w, a).syncNow();
  await engineFor(w, b).syncNow();
});

afterEach(() => {
  stopEngines();
  vi.unstubAllGlobals();
  b.db.close();
});

function renderAssign() {
  const router = createMemoryRouter(routes, {
    initialEntries: [`/expenses/${expenseId}/assign`],
  });
  render(<App router={router} />);
}

const row = (item: string, member: string, weight = 1): ItemAssignmentChange => ({
  item_id: item as ItemId,
  member_id: member as ItemAssignmentChange['member_id'],
  weight,
});

const line = (item: string) => screen.getByRole('button', { name: new RegExp(`^${item}, `) });

/** Ben taps on his phone: events in his outbox, not yet sent. */
async function benTaps(...rows: ItemAssignmentChange[]) {
  await saveAssignments({ groupId: w.groupId, memberId: w.ben }, expenseId, rows, b.db);
}

describe('assign screen with a second phone', () => {
  it('taps of another member appear with no reload, and local pending taps stay', async () => {
    renderAssign();
    await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' });
    // Ana taps Pizza. It waits in her outbox: this phone is not synced yet.
    await userEvent.click(line('Pizza'));
    await waitFor(async () => expect(await getDb().outbox.count()).toBe(1));

    // Ben taps Beer and Salad on his phone, then it reaches the server.
    await benTaps(row(ids.Beer as string, w.ben), row(ids.Salad as string, w.ben));
    expect(await engineFor(w, b).syncNow()).toBe('done');

    // Ana's phone syncs: it pushes her tap and pulls his.
    expect(await engineFor(w, a).syncNow()).toBe('done');
    expect(await screen.findByRole('button', { name: 'Beer, £\u202f9.00, Ben' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Salad, £\u202f6.00, Ben' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, Ana' })).toBeVisible();
    expect(screen.getByText(s.open(1))).toBeVisible();
  });

  it('a pending tap stays on top while a live update arrives', async () => {
    renderAssign();
    await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' });
    await userEvent.click(line('Pizza'));
    await waitFor(async () => expect(await getDb().outbox.count()).toBe(1));
    // Ben's tap reaches the server. Ana's phone only pulls: her own tap is not sent yet.
    await benTaps(row(ids.Water as string, w.ben));
    await engineFor(w, b).syncNow();
    const group = await getDb().groups.get(w.groupId);
    const page = w.server.log.filter((e) => e.seq > (group?.cursor_seq ?? 0));
    await storePulledPage(getDb(), w.groupId, group?.cursor_seq ?? 0, page);
    expect(await screen.findByRole('button', { name: 'Water, £\u202f2.00, Ben' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, Ana' })).toBeVisible();
    expect(await getDb().outbox.count()).toBe(1);
  });

  it('two phones tap different lines and the same shared line: both end with the same state', async () => {
    renderAssign();
    await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' });
    // At the same time, neither phone has synced.
    await userEvent.click(line('Pizza'));
    await userEvent.click(line('Beer'));
    await waitFor(async () => expect(await getDb().outbox.count()).toBe(1));
    await benTaps(
      row(ids.Pizza as string, w.ben),
      row(ids.Salad as string, w.ben),
      row(ids.Water as string, w.ben),
    );

    for (let round = 0; round < 2; round++) {
      expect(await engineFor(w, b).syncNow()).toBe('done');
      expect(await engineFor(w, a).syncNow()).toBe('done');
    }
    expect(
      await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, Ana and Ben' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Beer, £\u202f9.00, Ana' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Salad, £\u202f6.00, Ben' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Water, £\u202f2.00, Ben' })).toBeVisible();
    expect(await screen.findByText(/^(\d+) of \1 items? assigned/)).toBeVisible();
    expect(screen.queryByText(/does not count in balances yet/)).toBeNull();

    // Both phones hold the same expense, and the server too.
    const onA = (await loadState(w.groupId, a.db)).expenses[expenseId];
    const onB = (await loadState(w.groupId, b.db)).expenses[expenseId];
    expect(onA?.data).toEqual(onB?.data);
    expect(onA?.data).toEqual(w.server.state.expenses[expenseId]?.data);
    expect(onA?.data.shares.reduce((n, x) => n + x.amount, 0)).toBe(3350);
    // Every tap was a plain event. No conflict flag, no notice.
    const taps = w.server.log.filter((e) => e.type === 'expense.items_assigned');
    expect(taps.length).toBeGreaterThanOrEqual(2);
    expect(taps.every((e) => e.conflict === false)).toBe(true);
    expect((await loadSyncNotices(a.db, w.groupId)).conflicts).toEqual([]);
    expect((await loadSyncNotices(b.db, w.groupId)).conflicts).toEqual([]);
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    expect(within(totals).getByText('£ 33.50')).toBeVisible();
  });

  it('the live stream brings a tap to the open screen', async () => {
    const stream = new FakeStream();
    const engine = engineFor(w, a, { stream: stream.fn });
    engine.start();
    await until(() => engine.status.get().live);
    renderAssign();
    await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' });
    await benTaps(row(ids.Pizza as string, w.ben));
    await engineFor(w, b).syncNow();
    stream.current?.head(w.server.log.length);
    expect(await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, Ben' })).toBeVisible();
  });

  it('an expense that another phone deletes shows the deleted state with no reload', async () => {
    renderAssign();
    await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' });
    const state = await loadState(w.groupId, b.db);
    const version = state.expenses[expenseId]?.version ?? 1;
    w.server.pushDirect([
      ClientEvent.parse({
        ...buildEnvelope(
          { groupId: w.groupId, deviceId: 'device-b', authorMemberId: w.ben },
          expenseId,
          version,
        ),
        type: 'expense.deleted',
        entity_type: 'expense',
        payload: {},
      }),
    ]);
    await engineFor(w, a).syncNow();
    await expectHeading({ name: s.deletedTitle });
    await userEvent.setup();
  });
});
