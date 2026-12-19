import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter, matchPath } from '../src/app/router';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { resetAll } from './helpers';

beforeEach(resetAll);
afterEach(resetAll);

describe('an address with a broken percent-escape (UI-11)', () => {
  it('does not match a param route', () => {
    expect(matchPath('/expenses/:expenseId', '/expenses/%')).toBeNull();
    expect(matchPath('/expenses/:expenseId', '/expenses/%E0%A4%A')).toBeNull();
    expect(matchPath('/expenses/:expenseId', '/expenses/a%20b')).toEqual({
      params: { expenseId: 'a b' },
    });
  });

  it('shows Not found instead of the crash screen', async () => {
    const router = createMemoryRouter(routes, { initialEntries: ['/expenses/%'] });
    render(<App router={router} />);

    expect(await screen.findByText(en.screens.notFound.title)).toBeInTheDocument();
    expect(screen.queryByText(en.crash.message)).not.toBeInTheDocument();
  });
});
