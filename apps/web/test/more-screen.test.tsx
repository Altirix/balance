import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { PageHeader } from '../src/components/PageHeader';
import { SyncPill } from '../src/components/SyncPill';
import { UpdateBanner } from '../src/components/UpdateBanner';
import { en } from '../src/i18n/en';
import { dismissUpdate, pwaState } from '../src/state/pwa';
import { createStore } from '../src/state/store';
import { activeEngine } from '../src/state/sync-status';
import type { EngineStatus, SyncEngine } from '../src/sync/engine';
import { resetAll, expectHeading } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

afterEach(async () => {
  pwaState.set(() => ({ updateReady: false }));
  await resetAll();
});

describe('More screen', () => {
  it('heads the group rows with its name and keeps You last, as whole-row links', async () => {
    await world().save();
    renderAt('/more');
    await expectHeading({ level: 1, name: en.common.moreText });
    const m = en.screens.more;
    await screen.findByRole('heading', { level: 2, name: 'Flat 12' });
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual([
      'Flat 12',
      m.accessHeading,
      en.screens.settings.leaveHeading,
      m.youHeading,
    ]);
    const expected: [string, string][] = [
      [en.common.members, '/more/members'],
      [en.common.categories, '/more/categories'],
      [en.common.presets, '/more/presets'],
      [en.itemNames.title, '/more/item-names'],
      [en.recurring.title, '/more/recurring'],
      [en.common.groupData, '/more/export'],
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
    expect(screen.getByRole('link', { name: /^Group data/ })).toHaveTextContent(m.groupDataSub);
    // Each data entry is on More once, and the settings rows sit on More itself.
    expect(screen.queryByRole('link', { name: /^Settings and privacy/ })).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: new RegExp(`^${en.common.groupData}`) }),
    ).toHaveLength(1);
    expect(screen.getByText(en.common.groupCurrency)).toBeVisible();
    expect(screen.getByRole('button', { name: /^Group PIN/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /^Delete group/ })).toBeVisible();
    expect(screen.getByRole('link', { name: /^Members/ })).toHaveTextContent(
      m.membersLine(3, 'Ana'),
    );
  });

  it('sends an old settings link to More', async () => {
    await world().save();
    renderAt('/more/settings');
    await expectHeading({ level: 1, name: en.common.moreText });
  });

  it('stacks four avatars and a +N circle on the Members row (board MoreAvatarsPlusN)', async () => {
    await world({ members: ['Ana', 'Ben', 'Chloe', 'Dan', 'Eve', 'Finn'] }).save();
    renderAt('/more');
    const members = await screen.findByRole('link', { name: /^Members/ });
    await waitFor(() => expect(members).toHaveTextContent(en.common.plusMore(2)));
    const stack = members.querySelector('.member-stack');
    expect(stack?.querySelectorAll('.member-avatar')).toHaveLength(4);
    expect(stack).toHaveAttribute('aria-hidden', 'true');
    expect(members).toHaveTextContent(en.screens.more.membersLine(6, 'Ana'));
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
  afterEach(() => {
    dismissUpdate();
    activeEngine.set(null);
  });

  it('offers a new version, and leaves on Later', async () => {
    pwaState.set((s) => ({ ...s, updateReady: true }));
    render(<UpdateBanner />);
    expect(screen.getByText(en.update.ready)).toBeVisible();
    expect(screen.getByRole('button', { name: en.update.apply })).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: en.update.later }));

    expect(screen.queryByText(en.update.ready)).not.toBeInTheDocument();
  });

  it('stays, in place of the sync pill, while this device cannot sync without the update', () => {
    const status = createStore<Pick<EngineStatus, 'problem'>>({ problem: 'response' });
    activeEngine.set({ status } as unknown as SyncEngine);
    pwaState.set((s) => ({ ...s, updateReady: true }));

    render(
      <>
        <SyncPill />
        <UpdateBanner />
      </>,
    );

    expect(screen.getByText(en.update.toSync)).toBeVisible();
    expect(screen.getByRole('button', { name: en.update.apply })).toBeVisible();
    expect(screen.queryByRole('button', { name: en.update.later })).not.toBeInTheDocument();
    expect(screen.queryByRole('status', { name: en.sync.label })).not.toBeInTheDocument();
  });
});
