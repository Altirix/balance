import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { PageHeader } from '../src/components/PageHeader';
import { UpdateBanner } from '../src/components/UpdateBanner';
import { en } from '../src/i18n/en';
import { pwaState } from '../src/state/pwa';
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
  it('keeps Update now and Later for a ready update', () => {
    pwaState.set((s) => ({ ...s, updateReady: true }));
    render(<UpdateBanner />);
    expect(screen.getByRole('button', { name: en.update.apply })).toBeVisible();
    expect(screen.getByRole('button', { name: en.update.later })).toBeVisible();
  });
});
