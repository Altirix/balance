import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { GROUP_HOME_TITLE, resetAll, expectHeading } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(resetAll);

describe('app shell', () => {
  it('renders the landing route with landmarks', async () => {
    renderAt('/');
    await expectHeading({ level: 1, name: en.screens.landing.titleText });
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
    await expectHeading({ level: 1, name: en.common.createGroup });
  });

  it('bottom nav has five links and they navigate', async () => {
    await world().save();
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

    const targets: [string, string | RegExp][] = [
      [en.common.expenses, en.common.expenses],
      [en.common.activity, en.common.activity],
      [en.nav.summaries, en.screens.summaries.title],
      [en.common.moreText, en.common.moreText],
      [en.common.balances, GROUP_HOME_TITLE],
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
