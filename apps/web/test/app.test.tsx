import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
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
    expect(screen.getByRole('link', { name: en.screens.landing.create })).toHaveAttribute(
      'href',
      '/new',
    );
    expect(screen.queryByRole('navigation', { name: en.nav.label })).not.toBeInTheDocument();
  });

  it('navigates from landing to create group', async () => {
    renderAt('/');
    await userEvent.click(await screen.findByRole('link', { name: en.screens.landing.create }));
    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.createGroup.title }),
    ).toBeVisible();
  });

  it('bottom nav has five links and they navigate', async () => {
    await seedGroup();
    renderAt('/group');
    const nav = await screen.findByRole('navigation', { name: en.nav.label });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual([
      en.nav.balances,
      en.nav.expenses,
      en.nav.activity,
      en.nav.summaries,
      en.nav.more,
    ]);
    expect(within(nav).getByRole('link', { name: en.nav.balances })).toHaveAttribute(
      'aria-current',
      'page',
    );

    const targets: [string, string][] = [
      [en.nav.expenses, en.screens.expenses.title],
      [en.nav.activity, en.screens.activity.title],
      [en.nav.summaries, en.screens.summaries.title],
      [en.nav.more, en.screens.more.title],
      [en.nav.balances, en.screens.groupHome.title],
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
