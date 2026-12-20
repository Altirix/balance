import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, type RouteObject } from '../src/app/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { deleteExpense, updateExpense } from '../src/features/expenses/data';
import { ASSIGN_ROUTE_PATTERN } from '../src/features/receipt-assign/constants';
import { LONG_PRESS_MS } from '../src/components/useLongPress';
import { ReceiptAssign } from '../src/screens/receipt-assign';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll, expectHeading } from './helpers';
import { receiptPayload, seedReceipt } from './receipt-support';

afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

const s = en.receipt.assign;

/** The routes with the assign screen given its own pause before taps are written. */
function withTapWindow(list: readonly RouteObject[], ms: number): RouteObject[] {
  return list.map((route) =>
    route.path === ASSIGN_ROUTE_PATTERN
      ? { ...route, element: <ReceiptAssign tapWindowMs={ms} /> }
      : route.children === undefined
        ? route
        : ({ ...route, children: withTapWindow(route.children, ms) } as RouteObject),
  );
}

function renderAssign(expenseId: string, tapWindowMs?: number) {
  const list = tapWindowMs === undefined ? routes : withTapWindow(routes, tapWindowMs);
  const router = createMemoryRouter(list, {
    initialEntries: [`/expenses/${expenseId}/assign`],
  });
  const view = render(<App router={router} />);
  return Object.assign(router, { unmount: view.unmount });
}

/**
 * Closes the screen. The tap queue writes what still waits when the screen goes away, and its
 * writer starts in the next microtask, so after this every tap that was not discarded is on
 * its way to the outbox. No wait on the clock.
 */
async function closeScreen(router: { unmount: () => void }) {
  await act(async () => {
    router.unmount();
    await Promise.resolve();
    await Promise.resolve();
  });
}

/** The toggle button of a line, by the start of its accessible name. */
const line = (item: string) => screen.getByRole('button', { name: new RegExp(`^${item}, `) });

/** Events of type items_assigned in the outbox, in order. */
async function tapEvents() {
  return (await outboxEvents()).filter((e) => e.type === 'expense.items_assigned');
}

/** Rows of an items_assigned event as `[item, member, weight]` triples. */
function rowsOf(event: { payload: unknown } | undefined) {
  return (
    event?.payload as { assignments: { item_id: string; member_id: string; weight: number }[] }
  ).assignments;
}

describe('assign screen: reading the receipt', () => {
  it('names the lines, the state, and the totals', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await expectHeading({ name: s.title });
    expect(
      await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' }),
    ).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Beer, £\u202f9.00, no one yet' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Salad, £\u202f6.00, no one yet' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Water, £\u202f2.00, no one yet' })).toBeVisible();
    expect(screen.getByText(s.open(4))).toBeVisible();
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    expect(within(totals).getByText(en.common.notAssignedYet)).toBeVisible();
    expect(within(totals).getByText(en.common.receiptTotal)).toBeVisible();
    // Extras are listed, shared in proportion.
    expect(screen.getByRole('heading', { name: s.extrasHeading })).toBeVisible();
    expect(screen.getByText(s.service)).toBeVisible();
  });

  it('shows the state of the receipt in one sentence each way', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    expect(await screen.findByText(s.open(4))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: s.splitRest }));
    expect(await screen.findByText(/^(\d+) of \1 items? assigned/)).toBeVisible();
    expect(screen.queryByText(/does not count in balances yet/)).toBeNull();
    expect(screen.queryByText(/Open:/)).toBeNull();
  });
});

describe('assign screen: the service charge rule (04 Algorithms 3.16)', () => {
  const dinner = (g: { ana: string; ben: string; chloe: string }) => ({
    Pizza: [[g.ana, 1]] as const,
    Beer: [[g.ben, 1]] as const,
    Salad: [[g.chloe, 1]] as const,
    Water: [[g.ben, 1]] as const,
  });

  it('equally: the row says so, and each member with items pays the same part', async () => {
    const g = await seedReceipt({ assigned: dinner, serviceSplit: { mode: 'equal' } });
    renderAssign(g.expenseId);
    expect(await screen.findByText(en.expenses.serviceSplit.rowEqual)).toBeVisible();
    expect(screen.getByRole('heading', { name: s.extrasHeadingFee })).toBeVisible();
    expect(screen.getByText(s.feeHint)).toBeVisible();
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    // The service 1.50 over Ana, Ben, and Chloe: 0.50 each.
    expect(within(totals).getAllByText(/Service £ 0\.50/)).toHaveLength(3);
  });

  it('one person: the fee payer has a total even with no items', async () => {
    const g = await seedReceipt({
      assigned: dinner,
      serviceSplit: (m) => ({ mode: 'member', member_id: m.dan as never }),
    });
    renderAssign(g.expenseId);
    expect(await screen.findByText(en.expenses.serviceSplit.rowMember('Dan'))).toBeVisible();
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    const dan = within(totals).getByText('Dan').closest('li') as HTMLElement;
    expect(dan).toHaveTextContent('Service £ 1.50');
    expect(dan).toHaveTextContent('£ 1.50');
  });
});

describe('assign screen: tapping', () => {
  it('a tap toggles the chosen member at once and queues one event', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    const pizza = await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' });
    await userEvent.click(pizza);
    // At once: before the event is written.
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, Ana' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(s.open(3))).toBeVisible();
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    const [event] = await tapEvents();
    expect(rowsOf(event)).toEqual([{ item_id: g.lineIds.Pizza, member_id: g.ana, weight: 1 }]);
    expect(event).toMatchObject({ entity_id: g.expenseId, author_member_id: g.ana });
    // The state follows the event: the same text, no flicker.
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, Ana' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, Ana' }));
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' })).toBeVisible();
    await waitFor(async () => expect(await tapEvents()).toHaveLength(2));
    expect(rowsOf((await tapEvents())[1])).toEqual([
      { item_id: g.lineIds.Pizza, member_id: g.ana, weight: 0 },
    ]);
  });

  it('quick taps make one event with several rows', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.click(line('Pizza'));
    await userEvent.click(line('Salad'));
    await userEvent.click(line('Water'));
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    expect(rowsOf((await tapEvents())[0]).map((r) => r.item_id)).toEqual([
      g.lineIds.Pizza,
      g.lineIds.Salad,
      g.lineIds.Water,
    ]);
  });

  it('a double tap on one line in the same pause cancels out and queues nothing', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.dblClick(line('Pizza'));
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' })).toBeVisible();
    // A later tap is written after anything the double tap left: the outbox then holds only it.
    await userEvent.click(line('Water'));
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    expect(rowsOf((await tapEvents())[0])).toEqual([
      { item_id: g.lineIds.Water, member_id: g.ana, weight: 1 },
    ]);
  });

  it('the member switcher lets any member assign for any member', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    const group = screen.getByRole('group', { name: s.chooserLabel });
    // Ana is this device.
    expect(within(group).getByRole('button', { name: 'Ana, you' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(s.modeMine)).toBeVisible();
    await userEvent.click(within(group).getByRole('button', { name: 'Ben' }));
    expect(screen.getByText(s.modeFor('Ben'))).toBeVisible();
    await userEvent.click(line('Beer'));
    expect(screen.getByRole('button', { name: 'Beer, £\u202f9.00, Ben' })).toBeVisible();
    // The pressed state follows the chosen member.
    expect(line('Beer')).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(within(group).getByRole('button', { name: 'Ana, you' }));
    expect(line('Beer')).toHaveAttribute('aria-pressed', 'false');
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    const [event] = await tapEvents();
    expect(event?.author_member_id).toBe(g.ana);
    expect(rowsOf(event)).toEqual([{ item_id: g.lineIds.Beer, member_id: g.ben, weight: 1 }]);
  });

  it('shows each member with their own avatar tone on chips, lines and totals', async () => {
    const g = await seedReceipt({
      assigned: ({ ana, ben }) => ({
        Pizza: [
          [ana, 1],
          [ben, 1],
        ],
      }),
    });
    renderAssign(g.expenseId);
    // The tones of the decorative avatars inside `el`, in order.
    const tones = (el: HTMLElement) =>
      [
        ...el.querySelectorAll(
          '.member-avatar[aria-hidden="true"], [aria-hidden="true"] .member-avatar',
        ),
      ].map((a) => a.getAttribute('data-tone'));
    const group = within(await screen.findByRole('group', { name: s.chooserLabel }));
    // Join order picks the tone (memberTones): Ana 0, Ben 1, as on Balances and Members.
    expect(tones(group.getByRole('button', { name: 'Ana, you' }))).toEqual(['0']);
    expect(tones(group.getByRole('button', { name: 'Ben' }))).toEqual(['1']);
    expect(tones(screen.getByRole('button', { name: /^Pizza, / }))).toEqual(['0', '1']);
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    expect(tones(within(totals).getByText('Ben').closest('li')!)).toEqual(['1']);
  });

  it("starts the open receipt's member totals with each member's avatar tone", async () => {
    const g = await seedReceipt({
      assigned: ({ ana, ben }) => ({
        Pizza: [
          [ana, 1],
          [ben, 1],
        ],
      }),
    });
    render(
      <App router={createMemoryRouter(routes, { initialEntries: [`/expenses/${g.expenseId}`] })} />,
    );
    const label = await screen.findByRole('heading', { name: en.receipt.detail.totalsOpenHeading });
    const rows = within(label.nextElementSibling as HTMLElement).getAllByRole('listitem');
    const tone = (name: RegExp) =>
      rows
        .find((r) => name.test(r.textContent ?? ''))
        ?.querySelector('.member-avatar[aria-hidden="true"]')
        ?.getAttribute('data-tone');
    expect(tone(/Ana/)).toBe('0');
    expect(tone(/Ben/)).toBe('1');
  });

  it('sharing: several members on one line with equal weights', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    const group = screen.getByRole('group', { name: s.chooserLabel });
    await userEvent.click(line('Pizza'));
    await userEvent.click(within(group).getByRole('button', { name: 'Ben' }));
    await userEvent.click(line('Pizza'));
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, Ana and Ben' })).toBeVisible();
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    expect(rowsOf((await tapEvents())[0])).toHaveLength(2);
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    expect(within(totals).getByText('Ana')).toBeVisible();
    expect(within(totals).getByText('Ben')).toBeVisible();
  });

  it('weights: "Ana had 2 of 3" with the shares panel', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Beer, / });
    await userEvent.click(screen.getByRole('button', { name: s.sharesButton('Beer') }));
    const panel = screen.getByRole('group', { name: s.sharesGroup('Beer') });
    const more = (name: string) =>
      within(panel).getByRole('button', { name: s.more(name, 'Beer') });
    await userEvent.click(more('Ana'));
    await userEvent.click(more('Ana'));
    await userEvent.click(more('Ben'));
    expect(
      screen.getByRole('button', { name: 'Beer, £\u202f9.00, Ana 2 of 3 and Ben 1 of 3' }),
    ).toBeVisible();
    expect(within(panel).getByText('2 of 3')).toBeVisible();
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    const rows = rowsOf((await tapEvents())[0]);
    expect(rows).toEqual([
      { item_id: g.lineIds.Beer, member_id: g.ana, weight: 2 },
      { item_id: g.lineIds.Beer, member_id: g.ben, weight: 1 },
    ]);
    // Fewer: 2 to 1 to none removes the member.
    const fewer = within(panel).getByRole('button', { name: s.fewer('Ana', 'Beer') });
    await userEvent.click(fewer);
    await userEvent.click(fewer);
    expect(screen.getByRole('button', { name: 'Beer, £\u202f9.00, Ben' })).toBeVisible();
    expect(fewer).toBeDisabled();
    // Ben pays all of the beer, with the tax and the tip in proportion.
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    expect(within(totals).getByText(/Items £ 9\.00/)).toBeVisible();
  });

  it('a long press on a line opens the shares and does not toggle', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Salad, / });
    const salad = line('Salad');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    fireEvent.pointerDown(salad);
    act(() => vi.advanceTimersByTime(LONG_PRESS_MS + 80));
    fireEvent.pointerUp(salad);
    fireEvent.click(salad);
    vi.useRealTimers();

    expect(screen.getByRole('group', { name: s.sharesGroup('Salad') })).toBeVisible();
    expect(line('Salad')).toHaveAttribute('aria-pressed', 'false');
    // A short press still toggles. Its event is the only one: the long press queued nothing.
    await userEvent.click(salad);
    expect(line('Salad')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    expect(rowsOf((await tapEvents())[0])).toEqual([
      { item_id: g.lineIds.Salad, member_id: g.ana, weight: 1 },
    ]);
  });

  it('works with the keyboard: Tab to a line, Enter and Space toggle', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    line('Pizza').focus();
    await userEvent.keyboard('{Enter}');
    expect(line('Pizza')).toHaveAttribute('aria-pressed', 'true');
    await userEvent.keyboard(' ');
    expect(line('Pizza')).toHaveAttribute('aria-pressed', 'false');
    await userEvent.keyboard('{Enter}');
    // The details button is the next stop after the line.
    await userEvent.tab();
    expect(screen.getByRole('button', { name: s.sharesButton('Pizza') })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('group', { name: s.sharesGroup('Pizza') })).toBeVisible();
    // Every line explains the tap for screen readers.
    expect(line('Beer')).toHaveAccessibleDescription(s.tapAdd('Ana'));
    expect(line('Pizza')).toHaveAccessibleDescription(s.tapRemove('Ana'));
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    void g;
  });
});

describe('assign screen: totals and actions', () => {
  it('shows each member total with tax, service, and tip in proportion, and the open part', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.click(line('Pizza'));
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    // Ana has the only assigned line. The extras are shared in proportion to all the lines,
    // so the part for the lines with no one stays open.
    const row = within(totals).getByText('Ana').closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Items £ 12.00, Tax £ 0.41, Service £ 0.62, Tip £ 0.83');
    expect(within(row).getByText('£ 13.86')).toBeVisible();
    expect(within(totals).getByText(s.unassignedAmount(3, '£ 19.64'))).toBeVisible();
    expect(within(totals).getByText('£ 33.50')).toBeVisible();
    void g;
  });

  it('"Split the rest among everyone" gives each open line to every active member', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.click(line('Pizza'));
    await userEvent.click(screen.getByRole('button', { name: s.splitRest }));
    expect(await screen.findByText(/^(\d+) of \1 items? assigned/)).toBeVisible();
    expect(screen.queryByText(/does not count in balances yet/)).toBeNull();
    expect(screen.getByText(s.splitDone(3, 4))).toBeVisible();
    expect(screen.queryByRole('button', { name: s.splitRest })).not.toBeInTheDocument();
    expect(screen.getByText(s.splitRestNone)).toBeVisible();
    // The first tap and the split are written in order.
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    const rows = rowsOf((await tapEvents())[0]);
    expect(rows).toHaveLength(1 + 3 * 4);
    expect(line('Beer')).toHaveAccessibleName('Beer, £\u202f9.00, Ana, Ben, Chloe, and Dan');
  });

  it('"Split the rest among some members" lets you choose who', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.click(screen.getByRole('button', { name: s.splitRestChoose }));
    const picker = screen.getByRole('group', { name: s.splitRestGroup });
    await userEvent.click(within(picker).getByRole('checkbox', { name: 'Chloe' }));
    await userEvent.click(within(picker).getByRole('checkbox', { name: 'Dan' }));
    await userEvent.click(within(picker).getByRole('button', { name: en.common.splitTheRest }));
    expect(await screen.findByText(/^(\d+) of \1 items? assigned/)).toBeVisible();
    expect(screen.queryByText(/does not count in balances yet/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, Ana and Ben' })).toBeVisible();
    void g;
  });

  it('the choice needs at least one member', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.click(screen.getByRole('button', { name: s.splitRestChoose }));
    const picker = screen.getByRole('group', { name: s.splitRestGroup });
    for (const box of within(picker).getAllByRole('checkbox')) await userEvent.click(box);
    expect(within(picker).getByRole('button', { name: en.common.splitTheRest })).toBeDisabled();
    expect(within(picker).getByText(s.splitRestMemberNeeded)).toBeVisible();
    void g;
  });

  it('"Clear my items" removes the chosen member from every line, and only them', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    const group = screen.getByRole('group', { name: s.chooserLabel });
    await userEvent.click(line('Pizza'));
    await userEvent.click(line('Beer'));
    await userEvent.click(within(group).getByRole('button', { name: 'Ben' }));
    await userEvent.click(line('Beer'));
    await userEvent.click(within(group).getByRole('button', { name: 'Ana, you' }));
    await userEvent.click(screen.getByRole('button', { name: s.clearMine }));
    expect(screen.getByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Beer, £\u202f9.00, Ben' })).toBeVisible();
    expect(screen.getByText(s.clearDone('Ana', 2))).toBeVisible();
    expect(screen.getByRole('button', { name: s.clearMine })).toBeDisabled();
    // Clearing for another member names them.
    await userEvent.click(within(group).getByRole('button', { name: 'Ben' }));
    expect(screen.getByRole('button', { name: s.clearFor('Ben') })).toBeEnabled();
    await waitFor(async () => expect((await tapEvents()).length).toBeGreaterThan(0));
    void g;
  });
});

describe('assign screen: offline and a receipt that changes under it', () => {
  it('taps queue with no connection and wait in the outbox as pending', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.click(line('Pizza'));
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    const rows = await (await import('../src/db/store')).getDb().outbox.toArray();
    expect(rows.filter((r) => r.event.type === 'expense.items_assigned')).toEqual([
      expect.objectContaining({ state: 'pending' }),
    ]);
    expect(screen.getByText(s.offlineHint)).toBeVisible();
  });

  it('an expense deleted while the screen is open shows a clear state and queues no more taps', async () => {
    const g = await seedReceipt();
    const router = renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    await userEvent.click(line('Pizza'));
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    // Another device deletes it; here the delete arrives through the outbox, as a pending event.
    await deleteExpense({ groupId: g.groupId, memberId: g.ben }, g.expenseId, 2);
    await expectHeading({ name: s.deletedTitle });
    expect(screen.getByRole('alert')).toHaveTextContent(s.deletedBody);
    expect(screen.queryByRole('button', { name: /^Pizza, / })).toBeNull();
    expect(screen.getByRole('link', { name: en.common.backToExpenses })).toHaveAttribute(
      'href',
      '/expenses',
    );
    await closeScreen(router);
    expect(await tapEvents()).toHaveLength(1);
  });

  it('taps that wait when the expense is deleted are not queued', async () => {
    const g = await seedReceipt();
    const router = renderAssign(g.expenseId, 60_000);
    await screen.findByRole('button', { name: /^Pizza, / });
    // The tap waits in the queue for the pause; the delete arrives before it is written. The pause
    // is long here, so a busy machine cannot write the tap before the delete lands.
    await userEvent.click(line('Pizza'));
    await deleteExpense({ groupId: g.groupId, memberId: g.ben }, g.expenseId, 1);
    await expectHeading({ name: s.deletedTitle });
    // Closing the screen writes every tap that still waits: the discarded one must not be among them.
    await closeScreen(router);
    expect(await tapEvents()).toHaveLength(0);
  });

  it('an edit from another device shows a notice, the new lines, and keeps the screen', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    const edited = receiptPayload({
      payer: g.ana,
      scan: {
        currency: 'GBP',
        items: [
          { name: 'Pizza', line_minor: 1200 },
          { name: 'Pasta', line_minor: 1100 },
        ],
      },
    });
    await updateExpense({ groupId: g.groupId, memberId: g.ben }, g.expenseId, 1, edited.payload);
    expect(await screen.findByText(s.editedNotice)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Pasta, £\u202f11.00, no one yet' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /^Beer, / })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.common.ok }));
    expect(screen.queryByText(s.editedNotice)).toBeNull();
    // Taps go on, now against the new version.
    await userEvent.click(screen.getByRole('button', { name: /^Pasta, / }));
    await waitFor(async () => expect(await tapEvents()).toHaveLength(1));
    expect((await tapEvents())[0]?.base_version).toBe(2);
  });

  it('an expense that is not an item split has nothing to assign', async () => {
    const g = await seedReceipt();
    renderAssign(g.expenseId);
    await screen.findByRole('button', { name: /^Pizza, / });
    const { payload } = receiptPayload({ payer: g.ana });
    const equal = {
      ...payload,
      split: {
        method: 'equal' as const,
        inputs: { participants: [{ member_id: g.ana as never }] },
      },
      shares: payload.payers,
      items: [],
    };
    await updateExpense({ groupId: g.groupId, memberId: g.ben }, g.expenseId, 1, equal);
    await expectHeading({ name: s.notItemTitle });
    expect(screen.getByRole('link', { name: s.notItemLink })).toHaveAttribute(
      'href',
      `/expenses/${g.expenseId}`,
    );
  });

  it('an unknown expense ID says so', async () => {
    await seedReceipt();
    renderAssign('00000000-0000-7000-8000-00000000ffff');
    await expectHeading({ name: en.screens.notFound.title });
    expect(screen.getByText(en.receipt.assign.notFoundBody)).toBeVisible();
  });
});
