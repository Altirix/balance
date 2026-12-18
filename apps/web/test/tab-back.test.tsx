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

function renderAt(...entries: string[]) {
  const router = createMemoryRouter(routes, {
    initialEntries: entries,
    initialIndex: entries.length - 1,
  });
  render(<App router={router} />);
  return router;
}

function header(): HTMLElement {
  return screen.getByRole('banner');
}

/**
 * A plain click: user-event does not follow this header link in jsdom. Spec 51 taps it in a real
 * browser.
 */
async function tapBack() {
  fireEvent.click(await within(header()).findByRole('link', { name: en.common.backToPrevious }));
}

describe('Back on a group tab', () => {
  it.each(NAV_ITEMS.map((item) => item.to))('leads the header of the %s tab', async (path) => {
    await seedGroup();
    renderAt(path);
    // Waited for as a whole: Expenses draws its header again once the list loads.
    await waitFor(() =>
      expect(within(header()).getByRole('link', { name: en.common.backToPrevious })).toBeVisible(),
    );
  });

  it('goes back to the screen the person was on, not to the group list', async () => {
    await seedGroup();
    const router = renderAt('/group');
    await within(header()).findByRole('link', { name: en.common.backToPrevious });
    await router.navigate('/activity');
    await expectHeading({ level: 1, name: en.common.activity });
    await router.navigate('/more');
    await expectHeading({ level: 1, name: en.common.moreText });
    await tapBack();
    await waitFor(() => expect(router.state.location.pathname).toBe('/activity'));
    await tapBack();
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
  });

  it('with no earlier screen, goes to the group home, then from there to the group list', async () => {
    await seedGroup();
    const router = renderAt('/more');
    await expectHeading({ level: 1, name: en.common.moreText });
    await tapBack();
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    await tapBack();
    await waitFor(() => expect(router.state.location.pathname).toBe('/'));
  });

  it('is not on an inner screen, whose Back goes up to its tab', async () => {
    await seedGroup();
    renderAt('/more/members');
    const back = await within(header()).findByRole('link', { name: en.common.back });
    expect(back).toHaveAttribute('href', '/more');
    expect(
      within(header()).queryByRole('link', { name: en.common.backToPrevious }),
    ).not.toBeInTheDocument();
  });
});
