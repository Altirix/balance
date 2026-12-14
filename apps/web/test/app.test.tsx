import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { resetAll, seedGroup } from './helpers';

afterEach(resetAll);

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

describe('app shell', () => {
  it('renders the landing route with landmarks', async () => {
    renderAt('/');
    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.landing.titleText }),
    ).toBeVisible();
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.common.createGroup })).toHaveAttribute(
      'href',
      '/new',
    );
    expect(screen.queryByRole('navigation', { name: en.common.group })).not.toBeInTheDocument();
  });

  it('navigates from landing to create group', async () => {
    renderAt('/');
    await userEvent.click(await screen.findByRole('link', { name: en.common.createGroup }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.common.createGroup }),
    ).toBeVisible();
  });

  it('bottom nav has five links and they navigate', async () => {
    await seedGroup();
    renderAt('/group');
    const nav = await screen.findByRole('navigation', { name: en.common.group });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual([
      en.common.balances,
      en.common.expenses,
      en.common.activity,
      en.nav.summaries,
      en.common.moreText,
    ]);
    expect(within(nav).getByRole('link', { name: en.common.balances })).toHaveAttribute(
      'aria-current',
      'page',
    );

    const targets: [string, string][] = [
      [en.common.expenses, en.common.expenses],
      [en.common.activity, en.common.activity],
      [en.nav.summaries, en.screens.summaries.title],
      [en.common.moreText, en.common.moreText],
      [en.common.balances, en.common.balances],
    ];
    for (const [linkName, heading] of targets) {
      await userEvent.click(within(nav).getByRole('link', { name: linkName }));
      await waitFor(() =>
        expect(screen.getByRole('heading', { level: 1, name: heading })).toBeVisible(),
      );
      expect(within(nav).getByRole('link', { name: linkName })).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
  });

  it('shows a not-found screen for unknown paths', () => {
    renderAt('/nope');
    expect(screen.getByRole('heading', { name: en.screens.notFound.title })).toBeVisible();
  });
});
