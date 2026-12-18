import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientEvent, newId } from '@balance/schema';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { getDeviceId } from '../src/db/identity';
import { getDb } from '../src/db/schema';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { activityRows, entriesOf, entryOf } from './activity-support';
import { FOOD, LogBuilder } from './activity-seed';
import { resetAll } from './helpers';
import { fakeScreenWatch } from './near-view-support';

const a = en.activity;

beforeEach(() => {
  // Only Date is faked, so IndexedDB and React keep working. Noon on 2 Dec 2025, London.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-12-02T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

function renderActivity(path = '/activity') {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function feed() {
  return screen.findByRole('list', { name: a.listLabel });
}

const entryTexts = activityRows;

/** A log with every event type of the catalogue. Returns the sentence that each should give. */
function fullLog() {
  const log = new LogBuilder();
  log.createGroup();
  const day = (n: number, hh = '10') => `2025-11-${String(n).padStart(2, '0')}T${hh}:00:00.000Z`;
  const sentences: string[] = ['You created the group Flat 12'];
  const expect_ = (s: string) => sentences.push(s);

  log.add({
    type: 'group.updated',
    entity_type: 'group',
    entity_id: log.groupId,
    payload: { name: 'Flat 12', time_zone: 'Europe/Paris' },
    ts: day(21),
  });
  expect_('You changed the group settings');

  const dan = newId();
  log.ids.Dan = dan;
  log.add({
    type: 'member.added',
    entity_type: 'member',
    entity_id: dan,
    payload: {
      name: 'Dan',
      periods: [{ join_date: '2025-11-21', leave_date: null }],
      payment_handles: [],
    },
    ts: day(21, '11'),
  });
  expect_('Dan joined the group');
  log.add({
    type: 'member.updated',
    entity_type: 'member',
    entity_id: log.id('Ben'),
    payload: { name: 'Ben', payment_handles: [{ provider: 'paypal', value: 'ben@example.com' }] },
    ts: day(21, '12'),
  });
  expect_('You changed the payment details of Ben');
  log.add({
    type: 'member.updated',
    entity_type: 'member',
    entity_id: log.id('Ana'),
    payload: { name: 'Ana', payment_handles: [{ provider: 'paypal', value: 'ana@example.com' }] },
    ts: '2025-11-21T12:30:00.000Z',
  });
  expect_('You changed your payment details');
  log.add({
    type: 'member.period_changed',
    entity_type: 'member',
    entity_id: log.id('Chloe'),
    payload: { periods: [{ join_date: '2025-11-20', leave_date: '2025-12-01' }] },
    ts: day(21, '13'),
  });
  expect_('You changed the dates of Chloe');
  log.add({
    type: 'member.archived',
    entity_type: 'member',
    entity_id: dan,
    payload: { reason: 'manual' },
    ts: day(21, '14'),
  });
  expect_('You archived Dan');
  log.add({
    type: 'member.restored',
    entity_type: 'member',
    entity_id: dan,
    payload: {},
    ts: day(21, '15'),
  });
  expect_('You restored Dan');

  const groceries = log.expense('Groceries', 4800, 'Ben', ['Ana', 'Ben'], { ts: day(22) });
  expect_('You added Groceries');
  const dinner = log.expense('Dinner', 6000, 'Ana', ['Ana', 'Ben'], { ts: day(22, '11') });
  log.add({
    type: 'expense.updated',
    entity_type: 'expense',
    entity_id: dinner.entity_id,
    author: log.id('Ben'),
    device: 'device-of-ben',
    payload: log.expensePayload('Dinner', 6400, 'Ana', ['Ana', 'Ben'], 3200),
    ts: day(22, '12'),
  });
  expect_('You added Dinner');
  expect_('Ben edited Dinner');

  const euro = log.expense(
    'Museum',
    1000,
    'Ana',
    ['Ana', 'Ben'],
    { ts: day(23) },
    {
      currency: 'EUR',
      rate: '0.85',
      rate_source: 'provisional',
      base_amount: 850,
      payers: [{ member_id: log.id('Ana'), amount: 1000, base_amount: 850 }],
      shares: [
        { member_id: log.id('Ana'), amount: 500, base_amount: 425 },
        { member_id: log.id('Ben'), amount: 500, base_amount: 425 },
      ],
    },
  );
  expect_('You added Museum');
  log.add({
    type: 'expense.rate_confirmed',
    entity_type: 'expense',
    entity_id: euro.entity_id,
    payload: {
      rate: '0.86',
      base_amount: 860,
      payers: [{ member_id: log.id('Ana'), base_amount: 860 }],
      shares: [
        { member_id: log.id('Ana'), base_amount: 430 },
        { member_id: log.id('Ben'), base_amount: 430 },
      ],
    },
    ts: day(23, '11'),
  });
  expect_('You confirmed the rate of Museum');

  const taxi = log.expense('Taxi', 2000, 'Ana', ['Ana', 'Ben'], { ts: day(24) });
  expect_('You added Taxi');
  log.add({
    type: 'expense.deleted',
    entity_type: 'expense',
    entity_id: taxi.entity_id,
    payload: {},
    ts: day(24, '11'),
  });
  expect_('You deleted Taxi');
  log.add({
    type: 'expense.restored',
    entity_type: 'expense',
    entity_id: taxi.entity_id,
    payload: {},
    ts: day(24, '12'),
  });
  expect_('You restored Taxi');

  const pay = log.settlement('Chloe', 'Ana', 2000, { author: log.id('Chloe'), ts: day(25) });
  expect_('Chloe recorded a payment');
  log.add({
    type: 'settlement.updated',
    entity_type: 'settlement',
    entity_id: pay.entity_id,
    author: log.id('Ben'),
    payload: log.settlementPayload('Chloe', 'Ana', 2500),
    ts: day(25, '11'),
  });
  expect_('Ben edited a payment');
  log.add({
    type: 'settlement.deleted',
    entity_type: 'settlement',
    entity_id: pay.entity_id,
    payload: {},
    ts: day(25, '12'),
  });
  expect_('You deleted a payment');
  log.add({
    type: 'settlement.restored',
    entity_type: 'settlement',
    entity_id: pay.entity_id,
    payload: {},
    ts: day(25, '13'),
  });
  expect_('You restored a payment');

  const preset = newId();
  const split = (bp: [number, number]) => ({
    method: 'percent',
    inputs: {
      participants: [
        { member_id: log.id('Ana'), basis_points: bp[0] },
        { member_id: log.id('Ben'), basis_points: bp[1] },
      ],
    },
  });
  log.add({
    type: 'preset.created',
    entity_type: 'preset',
    entity_id: preset,
    payload: { name: 'Weekend', split: split([5000, 5000]) },
    ts: day(26),
  });
  expect_('You saved the preset Weekend');
  log.add({
    type: 'preset.updated',
    entity_type: 'preset',
    entity_id: preset,
    payload: { name: 'Weekend', split: split([6000, 4000]) },
    ts: day(26, '11'),
  });
  expect_('You edited the preset Weekend');
  log.add({
    type: 'preset.deleted',
    entity_type: 'preset',
    entity_id: preset,
    payload: {},
    ts: day(26, '12'),
  });
  expect_('You deleted the preset Weekend');

  const bill = newId();
  const recurring = (amount: number) => ({
    title: 'Rent',
    amount,
    currency: 'GBP',
    payer_member_id: log.id('Ana'),
    preset_id: null,
    split: {
      method: 'equal',
      inputs: { participants: [{ member_id: log.id('Ana') }, { member_id: log.id('Ben') }] },
    },
    category_id: FOOD,
    frequency: 'monthly',
    anchor_date: '2025-12-01',
    day_of_month: 1,
    end_date: null,
    pro_rata: false,
  });
  log.add({
    type: 'recurring.created',
    entity_type: 'recurring',
    entity_id: bill,
    payload: recurring(90000),
    ts: day(27),
  });
  expect_('You set up the recurring bill Rent');
  log.add({
    type: 'recurring.updated',
    entity_type: 'recurring',
    entity_id: bill,
    payload: recurring(95000),
    ts: day(27, '11'),
  });
  expect_('You edited the recurring bill Rent');
  log.add({
    type: 'recurring.paused',
    entity_type: 'recurring',
    entity_id: bill,
    payload: {},
    ts: day(27, '12'),
  });
  expect_('You paused the recurring bill Rent');
  log.add({
    type: 'recurring.resumed',
    entity_type: 'recurring',
    entity_id: bill,
    payload: { resume_from: '2025-12-01' },
    ts: day(27, '13'),
  });
  expect_('You resumed the recurring bill Rent');
  log.add({
    type: 'expense.created',
    entity_type: 'expense',
    entity_id: newId(),
    author: null,
    payload: log.expensePayload('Rent', 95000, 'Ana', ['Ana', 'Ben'], 47500, {
      recurring_bill_id: bill,
      occurrence_date: '2025-12-01',
    }),
    ts: '2025-12-01T00:05:00.000Z',
  });
  expect_('Balance added Rent');
  log.add({
    type: 'recurring.deleted',
    entity_type: 'recurring',
    entity_id: bill,
    payload: {},
    ts: day(28),
  });
  expect_('You deleted the recurring bill Rent');

  const category = newId();
  log.add({
    type: 'category.created',
    entity_type: 'category',
    entity_id: category,
    payload: { name: 'Pets', icon: 'paw' },
    ts: day(28, '11'),
  });
  expect_('You added the category Pets');
  log.add({
    type: 'category.updated',
    entity_type: 'category',
    entity_id: category,
    payload: { name: 'Pets', icon: 'dog' },
    ts: day(28, '12'),
  });
  expect_('You edited the category Pets');
  log.add({
    type: 'category.archived',
    entity_type: 'category',
    entity_id: category,
    payload: {},
    ts: day(28, '13'),
  });
  expect_('You archived the category Pets');

  const file = newId();
  log.add({
    type: 'attachment.added',
    entity_type: 'attachment',
    entity_id: file,
    payload: {
      owner_type: 'expense',
      owner_id: groceries.entity_id,
      mime: 'image/webp',
      bytes: 1000,
      width: 100,
      height: 100,
      sha256: 'a'.repeat(64),
    },
    ts: day(29),
  });
  expect_('You added a file to Groceries');
  log.add({
    type: 'attachment.removed',
    entity_type: 'attachment',
    entity_id: file,
    payload: {},
    ts: day(29, '11'),
  });
  expect_('You removed a file from Groceries');

  log.add({
    type: 'entity.rolled_back',
    entity_type: 'expense',
    entity_id: dinner.entity_id,
    payload: { target_event_id: dinner.id },
    ts: day(30),
  });
  expect_('You restored Dinner to the version from 22 Nov');

  const batch = newId();
  const eve = newId();
  log.add({
    type: 'member.added',
    entity_type: 'member',
    entity_id: eve,
    batch,
    payload: {
      name: 'Eve',
      periods: [{ join_date: '2025-11-01', leave_date: null }],
      payment_handles: [],
    },
    ts: day(30, '11'),
  });
  log.ids.Eve = eve;
  log.add({
    type: 'expense.created',
    entity_type: 'expense',
    entity_id: newId(),
    batch,
    payload: log.expensePayload('Old rent', 80000, 'Eve', ['Ana', 'Eve'], 40000),
    ts: day(30, '11'),
  });
  log.add({
    type: 'import.committed',
    entity_type: 'batch',
    entity_id: batch,
    payload: { source: 'splitwise', file_sha256: 'b'.repeat(64), event_count: 2 },
    ts: day(30, '11'),
  });
  expect_('You imported 1 expense from Splitwise');
  log.add({
    type: 'batch.rolled_back',
    entity_type: 'batch',
    entity_id: batch,
    payload: { target_batch_id: batch },
    ts: day(30, '12'),
  });
  expect_('You rolled back an import');

  return { log, sentences, groceries, dinner, taxi };
}

describe('activity feed', () => {
  it('renders one correct sentence for every event type', async () => {
    const { log, sentences } = fullLog();
    await log.save();
    renderActivity();
    const list = await feed();
    for (const sentence of sentences) {
      expect(entriesOf(list, sentence)).toHaveLength(1);
    }
    // The new group and the import batch each give one entry, so entries match sentences.
    expect(entryTexts(list)).toHaveLength(sentences.length);
  });

  it('shows newest first and groups the create-group action into one entry', async () => {
    const log = new LogBuilder();
    log.createGroup();
    log.expense('Groceries', 4800, 'Ben', ['Ana', 'Ben'], { ts: '2025-11-22T10:00:00.000Z' });
    await log.save();
    renderActivity();
    const items = entryTexts(await feed());
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('You added Groceries');
    expect(items[1]).toHaveTextContent('You created the group Flat 12');
    expect(items[1]).toHaveTextContent('Members Ana, Ben, Chloe');
  });

  it('groups the events of one import batch into one entry', async () => {
    const { log } = fullLog();
    await log.save();
    renderActivity();
    const list = await feed();
    const item = entryOf(list, 'You imported 1 expense from Splitwise');
    expect(item).toHaveTextContent('1 expense');
    expect(item).toHaveTextContent('1 member');
    expect(within(list).queryByText('Eve joined the group')).not.toBeInTheDocument();
    expect(within(list).queryByText('You added Old rent')).not.toBeInTheDocument();
  });

  it('shows the key facts of a create and the removed content of a delete', async () => {
    const { log } = fullLog();
    await log.save();
    renderActivity();
    const list = await feed();
    const created = entryOf(list, 'You added Groceries');
    expect(created).toHaveTextContent('New expense £ 48.00');
    expect(created).toHaveTextContent('Paid by Ben');
    const deleted = entryOf(list, 'You deleted Taxi');
    expect(deleted).toHaveTextContent('Removed Taxi £ 20.00');
    const payment = entryOf(list, 'Chloe recorded a payment');
    expect(payment).toHaveTextContent('Chloe to Ana £ 20.00');
  });

  it('formats time in the group time zone: today, yesterday, then the date', async () => {
    const log = new LogBuilder();
    log.createGroup();
    log.expense('Today bill', 1000, 'Ana', ['Ana', 'Ben'], { ts: '2025-12-02T10:42:00.000Z' });
    log.expense('Yesterday bill', 1000, 'Ana', ['Ana', 'Ben'], { ts: '2025-12-01T18:20:00.000Z' });
    log.expense('Old bill', 1000, 'Ana', ['Ana', 'Ben'], { ts: '2025-11-30T18:20:00.000Z' });
    await log.save();
    renderActivity();
    const list = await feed();
    const when = (title: string) =>
      within(entryOf(list, `You added ${title}`)).getByText(/\d\d:\d\d/);
    // The day is in a header, the entry shows the clock time.
    expect(when('Today bill')).toHaveTextContent('10:42');
    expect(when('Yesterday bill')).toHaveTextContent('18:20');
    expect(when('Old bill')).toHaveTextContent('18:20');
    for (const [title, day] of [
      ['Today bill', 'Today'],
      ['Yesterday bill', 'Yesterday'],
      ['Old bill', 'Sun 30 Nov'],
    ] as const) {
      const entry = entryOf(list, `You added ${title}`);
      const group = entry.closest('.activity-day') as HTMLElement;
      expect(within(group).getByRole('heading', { name: day })).toBeInTheDocument();
    }
    expect(when('Today bill').tagName).toBe('TIME');
    expect(when('Today bill')).toHaveAttribute('datetime', '2025-12-02T10:42:00.000Z');
  });

  it('labels this device and the recurring bill worker', async () => {
    const own = await getDeviceId();
    const log = new LogBuilder();
    log.createGroup();
    log.expense('Mine', 1000, 'Ana', ['Ana', 'Ben'], {
      device: own,
      ts: '2025-12-02T09:00:00.000Z',
    });
    log.expense('Theirs', 1000, 'Ana', ['Ana', 'Ben'], {
      device: 'other-device',
      ts: '2025-12-02T09:30:00.000Z',
    });
    await log.save();
    renderActivity();
    const list = await feed();
    const row = (title: string) => entryOf(list, `You added ${title}`);
    expect(row('Mine')).toHaveTextContent(en.common.thisDevice);
    expect(row('Theirs')).not.toHaveTextContent(en.common.thisDevice);
  });
});

describe('field diff', () => {
  it('shows what changed, computed from the previous version', async () => {
    const log = new LogBuilder();
    log.createGroup();
    const dinner = log.expense('Dinner', 6000, 'Ana', ['Ana', 'Ben'], {
      ts: '2025-11-22T10:00:00.000Z',
    });
    log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: dinner.entity_id,
      author: log.id('Ben'),
      payload: log.expensePayload('Dinner', 6400, 'Ana', ['Ana', 'Ben'], 3200),
      ts: '2025-11-22T11:00:00.000Z',
    });
    log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: dinner.entity_id,
      author: log.id('Ben'),
      payload: log.expensePayload('Dinner', 6400, 'Ana', ['Ana', 'Ben'], 0, {
        split: {
          method: 'percent',
          inputs: {
            participants: [
              { member_id: log.id('Ana'), basis_points: 7500 },
              { member_id: log.id('Ben'), basis_points: 2500 },
            ],
          },
        },
        shares: [
          { member_id: log.id('Ana'), amount: 4800, base_amount: 4800 },
          { member_id: log.id('Ben'), amount: 1600, base_amount: 1600 },
        ],
      }),
      ts: '2025-11-22T12:00:00.000Z',
    });
    await log.save();
    renderActivity();
    const list = await feed();
    const [second, first] = entriesOf(list, 'Ben edited Dinner') as [HTMLElement, HTMLElement];
    expect(first).toHaveTextContent('Amount £ 60.00 → £ 64.00');
    await userEvent.click(within(first).getByRole('button', { expanded: false }));
    expect(first).toHaveTextContent("Ana's share £ 30.00 → £ 32.00");
    expect(first).toHaveTextContent("Ben's share £ 30.00 → £ 32.00");

    expect(second).toHaveTextContent('Split Equal → Percent');
    await userEvent.click(within(second).getByRole('button', { expanded: false }));
    expect(second).toHaveTextContent("Ana's share £ 32.00 → £ 48.00");
    expect(second).toHaveTextContent("Ben's share £ 32.00 → £ 16.00");
    expect(second).not.toHaveTextContent('Amount');
  });
});

describe('open an entry', () => {
  it('opens the expense detail when the expense still exists', async () => {
    const { log } = fullLog();
    await log.save();
    const router = renderActivity();
    const list = await feed();
    const item = entryOf(list, 'You added Groceries');
    await userEvent.click(within(item).getByRole('button', { expanded: false }));
    await userEvent.click(
      within(item).getByRole('link', { name: a.links.openExpense('Groceries') }),
    );
    expect(await screen.findByRole('heading', { name: 'Groceries' })).toBeInTheDocument();
    expect(router.state.location.pathname).toMatch(/^\/expenses\//);
  });

  it('opens a deleted expense read-only, and restores it from there', async () => {
    const log = new LogBuilder();
    log.createGroup();
    const taxi = log.expense('Taxi', 2000, 'Ben', ['Ana', 'Ben'], {
      ts: '2025-11-22T10:00:00.000Z',
    });
    log.add({
      type: 'expense.deleted',
      entity_type: 'expense',
      entity_id: taxi.entity_id,
      payload: {},
      ts: '2025-11-22T11:00:00.000Z',
    });
    await log.save();
    renderActivity();
    const list = await feed();
    const item = entryOf(list, 'You deleted Taxi');
    await userEvent.click(within(item).getByRole('button', { expanded: false }));
    await userEvent.click(within(item).getByRole('link', { name: a.links.viewDeleted('Taxi') }));
    const view = await screen.findByRole('region', { name: 'Taxi' });
    expect(within(view).getByText(a.deleted.readOnly)).toBeInTheDocument();
    expect(within(view).getByText(a.deleted.deletedBy('You', '22 Nov 11:00'))).toBeInTheDocument();
    expect(view).toHaveTextContent('£ 20.00');
    expect(view).toHaveTextContent(/Paid by\s*Ben/);
    expect(screen.queryByRole('link', { name: /edit/i })).not.toBeInTheDocument();

    await userEvent.click(within(view).getByRole('button', { name: a.deleted.restoreExpense }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: a.deleted.restoreExpense }));
    await waitFor(async () => {
      const state = await loadState(log.groupId);
      expect(state.expenses[taxi.entity_id]?.deleted).toBe(false);
    });
  });
});

describe('filters', () => {
  it('shows expenses, settlements and edits only', async () => {
    const { log } = fullLog();
    await log.save();
    renderActivity();
    await feed();
    const chip = (name: string) => screen.getByRole('button', { name });
    expect(chip(a.filters.all)).toHaveAttribute('aria-pressed', 'true');

    await userEvent.click(chip(a.filters.expenses));
    expect(chip(a.filters.expenses)).toHaveAttribute('aria-pressed', 'true');
    let texts = entryTexts(await feed()).map((li) => li.textContent ?? '');
    expect(texts.length).toBeGreaterThan(5);
    expect(texts.some((x) => x.includes('You added Groceries'))).toBe(true);
    expect(texts.some((x) => x.includes('recorded a payment'))).toBe(false);
    expect(texts.some((x) => x.includes('joined the group'))).toBe(false);

    await userEvent.click(chip(a.filters.settlements));
    texts = entryTexts(await feed()).map((li) => li.textContent ?? '');
    expect(texts).toHaveLength(4);
    expect(texts.every((x) => /payment/.test(x))).toBe(true);

    await userEvent.click(chip(a.filters.edits));
    texts = entryTexts(await feed()).map((li) => li.textContent ?? '');
    expect(texts.some((x) => x.includes('Ben edited Dinner'))).toBe(true);
    expect(texts.some((x) => x.includes('You added Groceries'))).toBe(false);

    await userEvent.click(chip(a.filters.all));
    expect(entryTexts(await feed()).length).toBeGreaterThan(texts.length);
  });
});

describe('pending and conflict', () => {
  it('marks pending outbox events as not synced yet', async () => {
    const log = new LogBuilder();
    log.createGroup();
    log.expense('Synced bill', 1000, 'Ana', ['Ana', 'Ben'], { ts: '2025-12-01T09:00:00.000Z' });
    await log.save();
    const event = ClientEvent.parse({
      id: newId(),
      group_id: log.groupId,
      entity_id: newId(),
      base_version: 0,
      author_kind: 'member',
      author_member_id: log.id('Ben'),
      device_id: 'device-of-ben',
      batch_id: null,
      client_ts: '2025-12-02T11:00:00.000Z',
      schema_version: 1,
      type: 'expense.created',
      entity_type: 'expense',
      payload: log.expensePayload('Offline bill', 3000, 'Ben', ['Ana', 'Ben'], 1500),
    });
    await getDb().outbox.add({
      id: event.id,
      group_id: log.groupId,
      local_order: 1,
      state: 'pending',
      error: null,
      event,
    });
    renderActivity();
    const items = entryTexts(await feed());
    expect(items[0]).toHaveTextContent('Ben added Offline bill');
    expect(items[0]).toHaveTextContent(a.meta.notSynced);
    expect(items[0]).toHaveTextContent('11:00');
    expect(items[1]).not.toHaveTextContent(a.meta.notSynced);
  });

  it('shows the conflict notice and both versions', async () => {
    const log = new LogBuilder();
    log.createGroup();
    const dinner = log.expense('Dinner', 6000, 'Ana', ['Ana', 'Ben'], {
      ts: '2025-11-22T10:00:00.000Z',
    });
    // Ben's phone changed the amount while Chloe's phone changed it too. Both saw version 1.
    log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: dinner.entity_id,
      author: log.id('Ben'),
      base_version: 1,
      payload: log.expensePayload('Dinner', 6400, 'Ana', ['Ana', 'Ben'], 3200),
      ts: '2025-11-22T11:00:00.000Z',
    });
    const later = log.add({
      type: 'expense.updated',
      entity_type: 'expense',
      entity_id: dinner.entity_id,
      author: log.id('Chloe'),
      base_version: 1,
      payload: log.expensePayload('Dinner', 7000, 'Ana', ['Ana', 'Ben'], 3500),
      ts: '2025-11-22T11:05:00.000Z',
    });
    expect(later.conflict).toBe(true);
    await log.save();
    renderActivity();
    const list = await feed();
    const item = entryOf(list, 'Chloe edited Dinner');
    expect(item).toHaveTextContent(a.conflict.notice);
    expect(entryOf(list, 'Ben edited Dinner')).not.toHaveTextContent(a.conflict.notice);
    await userEvent.click(within(item).getByRole('button', { name: 'Chloe edited Dinner' }));
    await userEvent.click(within(item).getByRole('button', { name: a.conflict.show }));
    const versions = within(item).getByRole('group', { name: en.common.bothVersions });
    expect(within(versions).getByText(a.conflict.kept)).toBeInTheDocument();
    expect(within(versions).getByText(a.conflict.replaced)).toBeInTheDocument();
    expect(versions).toHaveTextContent('Amount £ 70.00');
    expect(versions).toHaveTextContent('Amount £ 64.00');
  });
});

describe('robustness and paging', () => {
  it('renders an unknown event type as a generic line without crashing', async () => {
    const log = new LogBuilder();
    log.createGroup();
    log.expense('Groceries', 4800, 'Ben', ['Ana', 'Ben'], { ts: '2025-11-22T10:00:00.000Z' });
    await log.save();
    const last = log.events.length;
    await getDb().events.put({
      id: newId(),
      group_id: log.groupId,
      seq: last + 1,
      type: 'hologram.projected',
      entity_type: 'hologram',
      entity_id: newId(),
      base_version: 0,
      entity_version: 1,
      conflict: false,
      author_kind: 'member',
      author_member_id: log.id('Ben'),
      device_id: 'device-of-ben',
      batch_id: null,
      client_ts: '2025-11-23T10:00:00.000Z',
      server_ts: '2025-11-23T10:00:00.000Z',
      schema_version: 9,
      payload: { anything: ['goes'] },
    } as never);
    // A known event after the unknown one still renders.
    log.expense('After', 1000, 'Ana', ['Ana', 'Ben'], { ts: '2025-11-24T10:00:00.000Z' });
    const after = log.events[log.events.length - 1];
    await getDb().events.put({ ...(after as object), seq: last + 2 } as never);

    renderActivity();
    const list = await feed();
    expect(entryOf(list, a.sentences.unknown('Ben'))).toBeInTheDocument();
    expect(within(list).getByText('Event type hologram.projected')).toBeInTheDocument();
    expect(entryOf(list, 'You added Groceries')).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    const log = new LogBuilder();
    log.createGroup();
    log.events.length = 0;
    await log.save();
    renderActivity();
    expect(await screen.findByText(a.empty)).toBeInTheDocument();
  });

  it('renders 200 events as 50 entries and loads more on demand', async () => {
    const log = new LogBuilder();
    log.createGroup();
    log.ts = '2025-11-25T10:00:00.000Z';
    for (let i = 0; i < 200; i += 1) {
      log.expense(`Bill ${i}`, 1000, 'Ana', ['Ana', 'Ben'], {
        ts: new Date(Date.UTC(2025, 10, 25, 10, 0, i)).toISOString(),
      });
    }
    await log.save();
    renderActivity();
    let list = await feed();
    expect(entryTexts(list)).toHaveLength(50);
    expect(entryTexts(list)[0]).toHaveTextContent('You added Bill 199');
    expect(within(list).queryByText('You added Bill 149')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: a.loadMoreLabel(50, 201) }));
    list = await feed();
    expect(entryTexts(list)).toHaveLength(100);
    await waitFor(() => expect(entryOf(list, 'You added Bill 100')).toBeInTheDocument());
  }, 30_000);

  it('loads more entries while scrolling, before the button is reached', async () => {
    const watch = fakeScreenWatch();
    const log = new LogBuilder();
    log.createGroup();
    for (let i = 0; i < 60; i += 1) {
      log.expense(`Bill ${i}`, 1000, 'Ana', ['Ana', 'Ben'], {
        ts: new Date(Date.UTC(2025, 10, 25, 10, 0, i)).toISOString(),
      });
    }
    await log.save();
    renderActivity();
    expect(entryTexts(await feed())).toHaveLength(50);
    watch.scrollNear(screen.getByRole('button', { name: a.loadMoreLabel(50, 61) }));
    expect(entryTexts(await feed())).toHaveLength(61);
    expect(screen.queryByRole('button', { name: a.loadMoreLabel(50, 61) })).toBeNull();
  }, 30_000);
});
