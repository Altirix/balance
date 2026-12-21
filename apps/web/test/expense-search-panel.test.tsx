import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { ProjectionState } from '@balance/core';
import {
  addToken,
  parseSearch,
  pickedOf,
  replaceWordBeingTyped,
  valueSuggestions,
  withPicks,
  type QueryContext,
} from '../src/features/expenses/query';
import { en } from '../src/i18n/en';
import { SearchPanel } from '../src/screens/search/SearchPanel';

const p = en.search.panel;

const CTX: QueryContext = {
  today: '2026-12-13',
  meId: 'me',
  currency: 'EUR',
  members: [
    { id: 'me', name: 'Marta', handle: 'marta' },
    { id: 'ines', name: 'Ines', handle: 'ines' },
    { id: 'tiago', name: 'Tiago', handle: 'tiago' },
  ],
  categories: [
    { id: 'eating-out', label: 'Eating out', parentId: null, handle: 'eating-out' },
    { id: 'groceries', label: 'Groceries', parentId: null, handle: 'groceries' },
  ],
};

/* Members in join order, for the avatar tones of the Paid by sheet. */
const STATE = {
  categories: {},
  members: Object.fromEntries(CTX.members.map((m) => [m.id, { id: m.id, data: { name: m.name } }])),
} as unknown as ProjectionState;

/** A stand-in count: how many operators the query holds, so each sheet row shows a number. */
const countOf = (query: string) => (query.match(/\b(in|paid):/g) ?? []).length + 1;

function Harness({ start = '' }: { start?: string }) {
  const [value, setValue] = useState(start);
  const [dismissed, setDismissed] = useState<string | null>(null);
  return (
    <SearchPanel
      words={en.search.lists.expenses}
      sheets={['in', 'paid', 'date']}
      days={new Set()}
      state={STATE}
      ctx={CTX}
      countOf={countOf}
      value={value}
      onType={setValue}
      onSet={setValue}
      dismissed={dismissed}
      onDismiss={setDismissed}
    />
  );
}

const field = () => screen.getByRole('searchbox', { name: en.search.lists.expenses.label });

describe('search typing helpers', () => {
  it('suggests members after a member key or @, and categories after in:', () => {
    expect(valueSuggestions('taxi paid:', CTX)).toEqual(['paid:me', 'paid:ines', 'paid:tiago']);
    expect(valueSuggestions('@ti', CTX)).toEqual(['@tiago']);
    expect(valueSuggestions('in:g', CTX)).toEqual(['in:groceries']);
    expect(valueSuggestions('paid:tiago', CTX)).toEqual([]);
    expect(valueSuggestions('paid: ', CTX)).toEqual([]);
  });

  it('writes a token at the end and a value over the word being typed', () => {
    expect(addToken('taxi', 'paid:')).toBe('taxi paid:');
    expect(addToken('taxi ', 'OR')).toBe('taxi OR ');
    expect(addToken('', '@me')).toBe('@me ');
    expect(replaceWordBeingTyped('taxi paid:ti', 'paid:tiago')).toBe('taxi paid:tiago ');
  });
});

describe('search panel', () => {
  it('opens the filter row on focus and writes a token, then offers values', async () => {
    render(<Harness />);
    expect(field()).toHaveAttribute('placeholder', en.search.lists.expenses.placeholder('ines'));
    expect(screen.queryByRole('group', { name: en.search.lists.expenses.filterRow })).toBeNull();
    await userEvent.click(field());
    const row = screen.getByRole('group', { name: en.search.lists.expenses.filterRow });
    await userEvent.click(
      within(row).getByRole('button', { name: p.tokenLabel('paid:', 'who paid') }),
    );
    expect(field()).toHaveValue('paid:');
    expect(field()).toHaveFocus();
    const values = screen.getByRole('listbox', { name: p.suggestions });
    await userEvent.click(within(values).getByRole('option', { name: 'paid:tiago' }));
    expect(field()).toHaveValue('paid:tiago ');
  });

  it('shows applied filters as chips; × takes the words out; + Filter goes back to the row', async () => {
    render(<Harness start="taxi paid:tiago >20" />);
    const chips = screen.getByRole('group', { name: p.activeRow });
    expect(within(chips).getByText('Paid by Tiago')).toBeVisible();
    expect(within(chips).getByText('Over € 20')).toBeVisible();
    await userEvent.click(
      within(chips).getByRole('button', { name: p.removeFilter('Paid by Tiago') }),
    );
    expect(field()).toHaveValue('taxi >20');

    await userEvent.click(screen.getByRole('button', { name: p.addFilter }));
    const row = screen.getByRole('group', { name: en.search.lists.expenses.filterRow });
    await userEvent.click(within(row).getByRole('button', { name: p.backToFilters(1) }));
    expect(screen.getByRole('group', { name: p.activeRow })).toBeVisible();
  });

  it('offers a phrase as a filter, and Use rewrites the query (board SearchB)', async () => {
    render(<Harness start="since 1999 cafe" />);
    expect(screen.getByText('Date since 1 Jan 1999')).toBeVisible();
    expect(screen.getByText('after:31dec1998 cafe')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.search.suggest.use }));
    expect(field()).toHaveValue('after:31dec1998 cafe');
    expect(screen.getByText('After 31 Dec 1998')).toBeVisible();
    expect(screen.queryByText(en.search.suggest.title, { exact: false })).toBeNull();
  });

  it('closes the offer for that query only', async () => {
    render(<Harness start="dinner over 30" />);
    await userEvent.click(screen.getByRole('button', { name: en.search.suggest.close }));
    expect(screen.queryByText('Total over € 30')).toBeNull();
    await userEvent.type(field(), ' x');
    expect(screen.getByText('Total over € 30')).toBeVisible();
  });

  it('shows a hint for what it read in its own way', async () => {
    render(<Harness start="foo:bar (taxi" />);
    const hints = screen.getAllByRole('status').map((h) => h.textContent);
    expect(hints).toEqual(['Unknown filter foo:', 'Added a missing )']);
  });
});

describe('filter sheets (gaps 54, 60)', () => {
  const parse = (q: string) => parseSearch(q, CTX);

  it('reads which categories or payers the query picks, and rewrites them', () => {
    const q = 'taxi in:eating-out OR in:groceries >20';
    const picked = pickedOf(parse(q), 'in', CTX);
    expect(picked.ids).toEqual(['eating-out', 'groceries']);
    expect(withPicks(q, picked, 'in', ['groceries'], CTX)).toBe('taxi >20 in:groceries ');
    expect(withPicks(q, picked, 'in', [], CTX)).toBe('taxi >20');
    expect(pickedOf(parse('paid:me paid:ines'), 'paid', CTX).ids).toEqual(['me', 'ines']);
    // A mixed OR or a NOT is not the sheet's: it stays as typed.
    expect(pickedOf(parse('paid:ines OR in:groceries -paid:tiago'), 'paid', CTX).ids).toEqual([]);
    expect(withPicks('', { ids: [], spans: [] }, 'paid', ['me', 'ines'], CTX)).toBe(
      'paid:me OR paid:ines ',
    );
  });

  it('ticks categories, reads back the operator, and writes it with Show', async () => {
    render(<Harness start="taxi" />);
    await userEvent.click(field());
    await userEvent.click(screen.getByRole('button', { name: en.common.category }));
    const sheet = await screen.findByRole('dialog', { name: en.common.category });
    expect(
      within(sheet).getByRole('searchbox', { name: en.common.searchCategories }),
    ).toBeVisible();
    await userEvent.click(within(sheet).getByRole('checkbox', { name: /^Eating out/ }));
    await userEvent.click(within(sheet).getByRole('checkbox', { name: /^Groceries/ }));
    const readback = within(sheet).getByRole('status');
    expect(readback).toHaveTextContent('Eating out or Groceries');
    expect(readback).toHaveTextContent('in:eating-out OR in:groceries');
    await userEvent.click(
      within(sheet).getByRole('button', { name: en.search.lists.expenses.show(3) }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field()).toHaveValue('taxi in:eating-out OR in:groceries ');
  });

  it('reopens the sheet from its chip with the ticks it wrote; Clear and × change nothing', async () => {
    render(<Harness start="paid:me OR paid:ines" />);
    await userEvent.click(field());
    const chip = screen.getByRole('button', { name: p.editFilter('Paid by me or Ines') });
    await userEvent.click(chip);
    const sheet = await screen.findByRole('dialog', { name: en.common.paidBy });
    expect(within(sheet).getByRole('checkbox', { name: /^Me \(Marta\)/ })).toBeChecked();
    expect(within(sheet).getByRole('checkbox', { name: /^Ines/ })).toBeChecked();
    expect(within(sheet).getByRole('checkbox', { name: /^Tiago/ })).not.toBeChecked();
    expect(within(sheet).getByRole('status')).toHaveTextContent('Paid by me or Ines');
    await userEvent.click(within(sheet).getByRole('button', { name: en.search.sheet.clear }));
    expect(within(sheet).queryByRole('status')).toBeNull();
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.close }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(field()).toHaveValue('paid:me OR paid:ines');
  });

  it('selects the words of a text chip in the field', async () => {
    render(<Harness start="lunch (taxi OR uber)" />);
    await userEvent.click(field());
    await userEvent.click(screen.getByRole('button', { name: p.editFilter('(taxi OR uber)') }));
    const input = field() as HTMLInputElement;
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([6, 20]);
  });
});
