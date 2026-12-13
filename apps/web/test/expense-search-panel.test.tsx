import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { QueryContext } from '../src/features/expenses/query';
import {
  addToken,
  replaceWordBeingTyped,
  valueSuggestions,
} from '../src/features/expenses/query/typing';
import { en } from '../src/i18n/en';
import { SearchPanel } from '../src/screens/expenses/SearchPanel';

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

function Harness({ start = '' }: { start?: string }) {
  const [value, setValue] = useState(start);
  const [dismissed, setDismissed] = useState<string | null>(null);
  return (
    <SearchPanel
      ctx={CTX}
      value={value}
      onType={setValue}
      onSet={setValue}
      dismissed={dismissed}
      onDismiss={setDismissed}
    />
  );
}

const field = () => screen.getByRole('searchbox', { name: en.expenses.list.search });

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
    expect(field()).toHaveAttribute('placeholder', p.placeholder('ines'));
    expect(screen.queryByRole('group', { name: p.filterRow })).toBeNull();
    await userEvent.click(field());
    const row = screen.getByRole('group', { name: p.filterRow });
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
    expect(within(chips).getByText('Over €20')).toBeVisible();
    await userEvent.click(
      within(chips).getByRole('button', { name: p.removeFilter('Paid by Tiago') }),
    );
    expect(field()).toHaveValue('taxi >20');

    await userEvent.click(screen.getByRole('button', { name: p.addFilter }));
    const row = screen.getByRole('group', { name: p.filterRow });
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
    expect(screen.queryByText('Total over €30')).toBeNull();
    await userEvent.type(field(), ' x');
    expect(screen.getByText('Total over €30')).toBeVisible();
  });

  it('shows a hint for what it read in its own way', async () => {
    render(<Harness start="foo:bar (taxi" />);
    const hints = screen.getAllByRole('status').map((h) => h.textContent);
    expect(hints).toEqual(['Unknown filter foo:', 'Added a missing )']);
  });
});
