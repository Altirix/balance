import { act, render, screen } from '@testing-library/react';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { isSheetPath } from '../src/components/AppShell';
import { en } from '../src/i18n/en';
import { resetAll, seedGroup } from './helpers';

afterEach(resetAll);

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

describe('full-screen sheets', () => {
  it('are Add expense, the expense detail, Edit expense and Settle up, and no other group screen', () => {
    expect(isSheetPath('/group/add')).toBe(true);
    // Board ExpenseDetail: Refund and Delete sit at the bottom edge, no tab bar.
    expect(isSheetPath('/expenses/e-1')).toBe(true);
    expect(isSheetPath('/expenses/e-1/edit')).toBe(true);
    expect(isSheetPath('/group/settle')).toBe(true);
    for (const path of [
      '/group',
      '/expenses',
      '/expenses/e-1/refund',
      '/group/pay',
      '/summaries',
    ]) {
      expect(isSheetPath(path)).toBe(false);
    }
  });

  it('Add expense has no tab bar and a summary line above Save', async () => {
    await seedGroup();
    renderAt('/group/add');
    const save = await screen.findByRole('button', { name: en.expenses.form.save });
    expect(screen.queryByRole('navigation', { name: en.common.group })).not.toBeInTheDocument();
    expect(save.closest('.form-actions')).toHaveTextContent(
      new RegExp(`^${en.sheets.expense.noPeople}`),
    );
  });

  it('the group home keeps the tab bar', async () => {
    await seedGroup();
    renderAt('/group');
    expect(await screen.findByRole('navigation', { name: en.common.group })).toBeVisible();
  });
});

describe('sheet summary strings', () => {
  it('say each share only when the split is even', () => {
    expect(en.sheets.expense.even('€38.00', 4, '€9.50')).toBe('€38.00 · split 4 ways · €9.50 each');
    expect(en.sheets.expense.uneven('€38.00', 3)).toBe('€38.00 · split 3 ways');
    expect(en.sheets.expense.uneven('€5.00', 1)).toBe('€5.00 · split 1 way');
  });
});

describe('moving to another screen', () => {
  it('focuses the content without scrolling, so a long screen opens at its top', async () => {
    await seedGroup();
    const router = renderAt('/group');
    await screen.findByRole('navigation', { name: en.common.group });
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await act(() => router.navigate('/expenses'));
    const main = document.getElementById('main');
    expect(focus.mock.contexts).toContain(main);
    expect(focus.mock.calls[focus.mock.contexts.indexOf(main)]).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
  });
});
