import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter } from '../src/app/router';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';
import { seedReceipt } from './receipt-support';

/*
 * The assign screen with a tiny receipt limit. The limit is mocked on fresh modules, so this
 * test has a file of its own: a later test in the same file would load lazy screens from the
 * fresh modules while its app came from the first ones.
 */

afterEach(() => {
  vi.doUnmock('@balance/schema');
  return resetAll();
});

const s = en.receipt.assign;

describe('assign screen message', () => {
  it('shows the dedicated message, not the generic one, when a tap is too large', async () => {
    // A tiny limit so that a seeded receipt can reach it.
    vi.resetModules();
    vi.doMock('@balance/schema', async (importOriginal) => ({
      ...(await importOriginal<typeof import('@balance/schema')>()),
      MAX_RECEIPT_ASSIGNEE_ENTRIES: 1,
    }));
    const { App: LimitedApp } = await import('../src/app/App');
    const { routes: limitedRoutes } = await import('../src/app/routes');
    const g = await seedReceipt();
    const router = createMemoryRouter(limitedRoutes, {
      initialEntries: [`/group/expenses/${g.expenseId}/assign`],
    });
    render(<LimitedApp router={router} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: /^Pizza, / }));
    expect(screen.queryByRole('alert')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Beer, / }));
    expect(await screen.findByRole('alert')).toHaveTextContent(s.tooLarge);
    expect(screen.queryByText(s.tapFailed)).toBeNull();
    expect(s.tooLarge).not.toMatch(/—/);
  });
});
