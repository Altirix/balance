import { render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, MemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { PageHeader } from '../src/components/PageHeader';
import { UpdateBanner } from '../src/components/UpdateBanner';
import { en } from '../src/i18n/en';
import { pwaState } from '../src/state/pwa';
import { buildCreateGroupEvents } from '../src/group/events';
import { toStoredEvent } from '../src/group/local';
import { resetAll, seedGroup, expectHeading } from './helpers';

afterEach(async () => {
  pwaState.set(() => ({ updateReady: false }));
  await resetAll();
});

function renderAt(path: string) {
  render(<App router={createMemoryRouter(routes, { initialEntries: [path] })} />);
}

describe('More screen', () => {
  it('shows the group name and grouped rows that are whole-row links', async () => {
    await seedGroup();
    renderAt('/more');
    await expectHeading({ level: 1, name: en.common.moreText });
    const m = en.screens.more;
    // The header pill holds the title; the group name is under it.
    await waitFor(() => expect(screen.getAllByText('Flat 12').length).toBeGreaterThanOrEqual(1));
    for (const heading of [
      en.common.group,
      m.dataHeading,
      m.accessHeading,
      en.screens.settings.leaveHeading,
    ]) {
      expect(screen.getByRole('heading', { level: 2, name: heading })).toBeVisible();
    }
    const expected: [string, string][] = [
      [en.common.members, '/more/members'],
      [en.common.categories, '/more/categories'],
      [en.common.presets, '/more/presets'],
      [en.recurring.title, '/more/recurring'],
      [en.common.yourData, '/more/export'],
    ];
    for (const [name, href] of expected) {
      // The accessible name is the label, then the row's second line where it has one.
      const link = screen.getByRole('link', { name: new RegExp(`^${name}`) });
      expect(link).toHaveAttribute('href', href);
      expect(link.querySelectorAll('svg')).toHaveLength(2);
    }
    expect(screen.getByRole('link', { name: /^Recurring bills/ })).toHaveTextContent(
      m.recurringNone,
    );
    expect(screen.getByRole('link', { name: /^Your data/ })).toHaveTextContent(m.yourDataSub);
    // Each data entry is on More once, and the settings rows sit on More itself.
    expect(screen.queryByRole('link', { name: /^Settings and privacy/ })).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: new RegExp(`^${en.common.yourData}`) }),
    ).toHaveLength(1);
    expect(screen.getByText(en.common.groupCurrency)).toBeVisible();
    expect(screen.getByRole('button', { name: /^Group PIN/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Delete group/ })).toBeVisible();
    expect(screen.getByText(m.groupLine(3, 'GBP', 'Ana'))).toBeVisible();
  });

  it('sends an old settings link to More', async () => {
    await seedGroup();
    renderAt('/more/settings');
    await expectHeading({ level: 1, name: en.common.moreText });
  });

  it('stacks the first four avatars and a +N circle for the rest (board MoreAvatarsPlusN)', async () => {
    const built = buildCreateGroupEvents({
      name: 'Flat 12',
      baseCurrency: 'GBP',
      timeZone: 'Europe/London',
      creatorName: 'Ana',
      otherNames: ['Ben', 'Chloe', 'Dan', 'Eve', 'Finn'],
      deviceId: 'device-of-ana',
      now: new Date('2025-09-01T10:00:00Z'),
    });
    await seedGroup({
      log: { ...built, stored: built.events.map((e, i) => toStoredEvent(e, i + 1)) },
    });
    renderAt('/more');
    const more = await screen.findByText(en.screens.more.moreMembers(2));
    const stack = more.closest('.more-group__avatars');
    expect(stack?.querySelectorAll('.member-avatar')).toHaveLength(4);
    expect(stack).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText(en.screens.more.groupLine(6, 'GBP', 'Ana'))).toBeVisible();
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
    expect(screen.getByRole('link', { name: en.common.back })).toHaveAttribute('href', '/expenses');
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
  it('keeps Update now and Later for a ready update', () => {
    pwaState.set((s) => ({ ...s, updateReady: true }));
    render(<UpdateBanner />);
    expect(screen.getByRole('button', { name: en.update.apply })).toBeVisible();
    expect(screen.getByRole('button', { name: en.update.later })).toBeVisible();
  });
});
