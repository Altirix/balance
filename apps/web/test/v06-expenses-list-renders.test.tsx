import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter } from '../src/app/router';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { addExpense } from '../src/features/expenses/actions';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/expense-draft';
import { formatShortDate } from '../src/group/format';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { seedWithDan } from './expenses-support';

/*
 * Every expense row draws its label with formatShortDate, once per render. Counting its calls
 * counts row renders: typing in the search must not draw again the rows that stay the same.
 */
vi.mock('../src/group/format', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/group/format')>();
  return { ...real, formatShortDate: vi.fn(real.formatShortDate) };
});

const ROWS = 12;
const l = en.expenses.list;
const rowRenders = vi.mocked(formatShortDate);

beforeEach(async () => {
  const g = await seedWithDan();
  const ids = [g.ana, g.ben, g.chloe];
  for (let i = 0; i < ROWS; i += 1) {
    const day = String(1 + (i % 6)).padStart(2, '0');
    const draft = {
      ...newExpenseDraft({ date: `2025-11-${day}`, payerId: g.ben, participantIds: ids }),
      title: `${i < 3 ? 'Kiwi' : 'Pear'} shop ${i}`,
      amount: `${10 + i}.00`,
    };
    const payload = buildExpensePayload(draft, {
      currency: 'GBP',
      groupMemberIds: [...ids, g.dan],
    });
    await addExpense({ groupId: g.groupId, memberId: g.ana }, { ...payload, note: null });
  }
});

afterEach(async () => {
  await resetAll();
});

async function showList() {
  render(<App router={createMemoryRouter(routes, { initialEntries: ['/expenses'] })} />);
  await screen.findByRole('link', { name: /^Kiwi shop 0,/ });
  expect(document.querySelectorAll('.expense-row')).toHaveLength(ROWS);
}

describe('expenses list renders', () => {
  it('does not draw the rows again while a search that keeps every row is typed', async () => {
    await showList();
    rowRenders.mockClear();

    await userEvent.type(screen.getByRole('searchbox', { name: l.search }), 'shop');
    await screen.findByText(l.resultLine(ROWS, '£ 186.00'));

    expect(document.querySelectorAll('.expense-row')).toHaveLength(ROWS);
    expect(rowRenders).toHaveBeenCalledTimes(0);
  });

  it('draws only the rows of a search that change, and draws them all back when cleared', async () => {
    await showList();
    const box = screen.getByRole('searchbox', { name: l.search });
    await userEvent.type(box, 'kiwi');
    await screen.findByText(l.resultLine(3, '£ 33.00'));

    rowRenders.mockClear();
    await userEvent.clear(box);
    await screen.findByText(l.resultLine(ROWS, '£ 186.00'));

    // The 9 rows hidden by "kiwi" are drawn again; the 3 that stayed are not.
    expect(rowRenders).toHaveBeenCalledTimes(ROWS - 3);
  });
});
