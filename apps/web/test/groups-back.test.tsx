import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { NAV_ITEMS } from '../src/components/BottomNav';
import { en } from '../src/i18n/en';
import { expectHeading, resetAll, seedGroup } from './helpers';

afterEach(async () => {
  await resetAll();
});

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

function header(): HTMLElement {
  return screen.getByRole('banner');
}

describe('Back to your groups', () => {
  it.each(NAV_ITEMS.map((item) => item.to))('leads the header of the %s tab', async (path) => {
    await seedGroup();
    renderAt(path);
    const back = await within(header()).findByRole('link', { name: en.common.backToGroups });
    expect(back).toHaveAttribute('href', '/');
  });

  it('opens the group list', async () => {
    await seedGroup();
    const router = renderAt('/expenses');
    await expectHeading({ level: 1, name: en.common.expenses });
    // A plain click: user-event does not follow this header link in jsdom. Spec 51 taps it in a
    // real browser.
    fireEvent.click(within(header()).getByRole('link', { name: en.common.backToGroups }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('is not on an inner screen, whose Back goes up to its tab', async () => {
    await seedGroup();
    renderAt('/more/members');
    const back = await within(header()).findByRole('link', { name: en.common.back });
    expect(back).toHaveAttribute('href', '/more');
    expect(
      within(header()).queryByRole('link', { name: en.common.backToGroups }),
    ).not.toBeInTheDocument();
  });
});
