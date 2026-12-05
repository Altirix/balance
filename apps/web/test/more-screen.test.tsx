import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { PageHeader } from '../src/components/PageHeader';
import { UpdateBanner } from '../src/components/UpdateBanner';
import { en } from '../src/i18n/en';
import { pwaState } from '../src/state/pwa';
import { resetAll, seedGroup } from './helpers';

afterEach(async () => {
  pwaState.set(() => ({ updateReady: false, offlineReady: false }));
  await resetAll();
});

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe('More screen', () => {
  it('shows the group name and grouped rows that are whole-row links', async () => {
    await seedGroup();
    renderAt('/more');
    expect(
      await screen.findByRole('heading', { level: 1, name: en.screens.more.title }),
    ).toBeVisible();
    const m = en.screens.more;
    // The group name is in the app bar and under the title.
    await waitFor(() => expect(screen.getAllByText('Flat 12').length).toBeGreaterThanOrEqual(2));
    for (const heading of [m.groupHeading, m.dataHeading, m.settingsHeading]) {
      expect(screen.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    }
    const expected: [string, string][] = [
      [m.members, '/more/members'],
      [en.categories.moreLink, '/more/categories'],
      [en.presets.title, '/more/presets'],
      [en.recurring.title, '/more/recurring'],
      [m.exportImport, '/more/export'],
      [m.importOther, '/more/import'],
      [m.settings, '/more/settings'],
    ];
    for (const [name, href] of expected) {
      const link = screen.getByRole('link', { name });
      expect(link).toHaveAttribute('href', href);
      expect(link.querySelectorAll('svg')).toHaveLength(2);
    }
    expect(screen.queryByText(en.screens.placeholder)).not.toBeInTheDocument();
  });

  it('keeps the sync pill out of entry screens', async () => {
    renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('status', { name: en.sync.label })).not.toBeInTheDocument();
  });
});

describe('PageHeader', () => {
  it('draws the title as the h1 with a back link and a trailing action', () => {
    render(
      <MemoryRouter>
        <PageHeader
          title="Groceries"
          backTo="/expenses"
          action={<button type="button">Edit</button>}
        />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Groceries' })).toHaveAttribute(
      'id',
      'screen-title',
    );
    expect(screen.getByRole('link', { name: en.header.back })).toHaveAttribute('href', '/expenses');
    expect(screen.getByRole('button', { name: 'Edit' })).toBeVisible();
  });

  it('has no back button without backTo', () => {
    render(
      <MemoryRouter>
        <PageHeader title="Balances" titleId="t" />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Balances' })).toHaveAttribute('id', 't');
  });
});

describe('UpdateBanner', () => {
  it('shows the offline-ready banner as one line with a close icon button', async () => {
    render(<UpdateBanner />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    act(() => pwaState.set((s) => ({ ...s, offlineReady: true })));
    const banner = screen.getByRole('status');
    expect(banner).toHaveTextContent(en.update.offlineReady);
    expect(banner).toHaveClass('update-banner--line');
    const close = within(banner).getByRole('button', { name: en.update.dismiss });
    expect(close).toHaveClass('icon-button');
    expect(close).toHaveTextContent('');
    await userEvent.click(close);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps Update now and Later for a ready update', () => {
    pwaState.set((s) => ({ ...s, updateReady: true }));
    render(<UpdateBanner />);
    expect(screen.getByRole('button', { name: en.update.apply })).toBeVisible();
    expect(screen.getByRole('button', { name: en.update.later })).toBeVisible();
  });
});
