import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dateInZone } from '../src/group/events';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { renderAt } from './render-at';
import { world, type Saved } from './world';

/** A window as wide as the desktop boards: every media query matches. */
function wideWindow() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

/** jsdom lays nothing out and has no scrolling: record what the app asks to bring into view. */
const scrolledTo: Element[] = [];
beforeEach(() => {
  scrolledTo.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this);
  };
});
afterEach(() => {
  // @ts-expect-error -- jsdom has no scrollIntoView; put it back as it was.
  delete Element.prototype.scrollIntoView;
});

/** The id of the seeded expense with this title. */
function expenseId(seeded: Saved<string>, title: string): string {
  const event = seeded.events.find(
    (e) => e.type === 'expense.created' && e.payload.title === title,
  );
  if (event === undefined) throw new Error(`no expense ${title}`);
  return event.entity_id;
}

let seeded: Saved<string>;
beforeEach(async () => {
  wideWindow();
  seeded = await world({ members: ['Ana', 'Ben'] })
    .expense({
      title: 'Taxi',
      date: dateInZone('Europe/London'),
      payers: { Ana: 2000 },
      shares: { Ana: 1000, Ben: 1000 },
    })
    .save();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await resetAll();
});

/** Opens an Activity entry beside the list and returns its change. */
async function openChange(sentence: RegExp): Promise<HTMLElement> {
  await userEvent.click(await screen.findByRole('link', { name: sentence }));
  return screen.findByRole('region', { name: /^What changed · / });
}

describe('screens as panels on a wide window (boards DesktopAddExpense, DesktopExpenses)', () => {
  it('opens Add expense beside Balances, which stays in reach, and Escape closes it like Back', async () => {
    const router = renderAt('/group');
    await userEvent.click(await screen.findByRole('link', { name: en.common.addExpense }));
    const title = await screen.findByRole('heading', { level: 1, name: en.expenses.form.titleAdd });
    const panel = title.closest<HTMLElement>('.desk-panel');
    expect(panel).not.toBeNull();
    expect(within(panel!).getByRole('link', { name: en.common.close })).toBeInTheDocument();
    // Balances stays beside the form, not dimmed or out of reach.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: en.common.addExpense })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    expect(screen.queryByRole('heading', { name: en.expenses.form.titleAdd })).toBeNull();
  });

  it('shows an expense beside the Expenses list, with no dimmed page', async () => {
    renderAt('/expenses');
    await userEvent.click(await screen.findByRole('link', { name: /^Taxi/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Taxi' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Taxi/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('marks the expense opened from Activity as the current row of the list and brings it into view', async () => {
    const router = renderAt('/activity');
    const card = await openChange(/^You added Taxi/);
    await userEvent.click(within(card).getByRole('link', { name: /Taxi/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Taxi' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/expenses/${expenseId(seeded, 'Taxi')}`);
    const row = screen.getByRole('link', { name: /^Taxi/ });
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(scrolledTo).toContain(row.closest('li'));
  });

  it('draws the list down to an old expense opened beside it, past the first page', async () => {
    await resetAll();
    const shops = world({ members: ['Ana', 'Ben'] });
    for (let i = 0; i < 70; i += 1) {
      shops.expense({
        title: `Shop ${i + 1}`,
        // Shop 1 is the oldest, last in the list.
        date: `2025-10-${String(Math.floor(i / 3) + 1).padStart(2, '0')}`,
        payers: { Ana: 1000 },
        shares: { Ana: 500, Ben: 500 },
      });
    }
    seeded = await shops.save();
    renderAt(`/expenses/${expenseId(seeded, 'Shop 1')}`);
    expect(await screen.findByRole('heading', { level: 1, name: 'Shop 1' })).toBeInTheDocument();
    const row = await screen.findByRole('link', { name: /^Shop 1\b/ });
    expect(row).toHaveAttribute('aria-current', 'true');
    expect(screen.getAllByRole('link', { current: true })).toEqual([row]);
  });

  it('keeps the search on the list beside an expense opened from it, and after closing it', async () => {
    const router = renderAt('/expenses');
    const box = await screen.findByRole('searchbox', { name: en.search.lists.expenses.label });
    await userEvent.type(box, 'taxi');
    await vi.waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    await userEvent.click(screen.getByRole('link', { name: /^Taxi/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Taxi' })).toBeInTheDocument();
    // The list beside the expense is the one that was searched.
    expect(screen.getByRole('searchbox', { name: en.search.lists.expenses.label })).toHaveValue(
      'taxi',
    );
    await userEvent.keyboard('{Escape}');
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    expect(screen.getByRole('searchbox', { name: en.search.lists.expenses.label })).toHaveValue(
      'taxi',
    );
  });

  it('starts a clean list beside an expense opened from Balances, not the search left earlier', async () => {
    const router = renderAt('/expenses');
    const box = await screen.findByRole('searchbox', { name: en.search.lists.expenses.label });
    await userEvent.type(box, 'is:payment');
    await vi.waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
    await userEvent.click(screen.getAllByRole('link', { name: en.common.balances })[0]!);
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    // Recently on Balances lists the expense (board Desktop).
    const recent = await screen.findByRole('region', { name: en.summary.desk.recently });
    await userEvent.click(within(recent).getByRole('link', { name: /^Taxi/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Taxi' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: en.search.lists.expenses.label })).toHaveValue('');
  });

  it('opens an Activity entry beside the list only when picked, and × closes it', async () => {
    const router = renderAt('/activity');
    await screen.findByRole('list', { name: en.activity.listLabel });
    expect(screen.queryByRole('region', { name: /^What changed · / })).toBeNull();

    const changed = await openChange(/^You added Taxi/);
    expect(within(changed).getByRole('heading', { level: 1, name: 'Taxi' })).toBeInTheDocument();
    const row = screen.getByRole('link', { name: /^You added Taxi/ }).parentElement;
    expect(row).toHaveAttribute('aria-current', 'true');

    await userEvent.click(screen.getByRole('link', { name: en.common.close }));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/activity'));
    expect(screen.queryByRole('region', { name: /^What changed · / })).toBeNull();
    expect(screen.getByRole('list', { name: en.activity.listLabel })).toBeInTheDocument();
  });

  it('shows the picked change as the Expense detail parts, with its undo and the expense link', async () => {
    renderAt('/activity');
    const card = await openChange(/^You added Taxi/);
    const field = (label: string) => within(card).getByText(label).nextElementSibling;
    expect(field(en.common.paidBy)).toHaveTextContent('Ana');
    expect(field(en.activity.panel.card.what)).toHaveTextContent(en.activity.panel.actions.created);
    expect(within(card).getByRole('link', { name: /Taxi/ })).toBeInTheDocument();
    await userEvent.click(within(card).getByRole('button', { name: /^Undo this change/ }));
    expect(
      await screen.findByRole('dialog', { name: en.activity.undo.remove.title.expense }),
    ).toBeInTheDocument();
  });

  it('shows a deleted expense in the card itself, read-only, with its shares and Restore', async () => {
    renderAt('/activity');
    const first = await openChange(/^You added Taxi/);
    await userEvent.click(within(first).getByRole('button', { name: /^Undo this change/ }));
    const dialog = await screen.findByRole('dialog', {
      name: en.activity.undo.remove.title.expense,
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: en.activity.undo.remove.confirm }),
    );

    // The delete's card is the deleted expense, not a link to it.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const card = await openChange(/^You deleted Taxi/);
    await within(card).findByText(en.activity.deleted.readOnly);
    expect(within(card).getByText(/^Deleted by You, /)).toBeInTheDocument();
    expect(within(card).getByRole('heading', { name: 'Taxi' })).toBeInTheDocument();
    expect(within(card).getByRole('heading', { name: en.common.shares })).toBeInTheDocument();
    expect(
      within(card).getByRole('button', { name: en.activity.deleted.restoreExpense }),
    ).toBeInTheDocument();
    expect(within(card).queryByRole('link', { name: /deleted/i })).toBeNull();
  });

  it('puts By category and By member of Summary in the side column', async () => {
    renderAt('/summaries');
    const member = await screen.findByRole('region', { name: en.summary.byMember });
    expect(member.closest('.app-side')).not.toBeNull();
  });
});
