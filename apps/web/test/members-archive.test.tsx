import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedBalancesGroup } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { resetAll, expectHeading } from './helpers';

afterEach(resetAll);

const m = en.members;

function renderMembers() {
  const router = createMemoryRouter(routes, { initialEntries: ['/more/members'] });
  render(<App router={router} />);
}

async function seed() {
  return seedBalancesGroup({
    names: ['Ana', 'Ben', 'Chloe'],
    expenses: [
      {
        title: 'Dinner',
        date: '2025-11-20',
        payers: { Ana: 6000 },
        shares: { Ana: 2000, Ben: 2000, Chloe: 2000 },
      },
    ],
  });
}

async function manage(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: m.manage(name) }));
}

/** Archive opens the confirm sheet over the member screen. */
async function openSheet() {
  await userEvent.click(await screen.findByRole('button', { name: en.common.archiveMember }));
  return screen.findByRole('alertdialog', { name: m.archive.title });
}

async function archive(name: string) {
  await manage(name);
  const sheet = await openSheet();
  await userEvent.click(within(sheet).getByRole('button', { name: en.common.archiveMember }));
  await screen.findByRole('list', { name: m.archive.listLabel });
}

describe('archive and restore a member', () => {
  it('shows what happens, queues member.archived, and lists the member as archived', async () => {
    await seed();
    renderMembers();
    await manage('Ben');
    const sheet = await openSheet();
    expect(within(sheet).getByText(m.archive.keepsBalance)).toBeVisible();
    expect(within(sheet).getByText(m.archive.hidden)).toBeVisible();
    expect(
      within(sheet).getByText(m.archive.owes('Ben', '£ 20.00'), { exact: false }),
    ).toBeVisible();
    expect(await outboxEvents()).toHaveLength(0);

    await userEvent.click(within(sheet).getByRole('button', { name: en.common.archiveMember }));
    expect(await screen.findByText(m.archive.saved('Ben'))).toBeVisible();

    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'member.archived',
      entity_type: 'member',
      payload: { reason: 'manual' },
    });

    const archived = await screen.findByRole('list', { name: m.archive.listLabel });
    expect(within(archived).getByText('Ben')).toBeVisible();
    const active = screen.getByRole('list', { name: m.listLabel });
    expect(within(active).queryByText('Ben')).toBeNull();
  });

  it('closing the confirm sheet queues nothing', async () => {
    await seed();
    renderMembers();
    await manage('Ben');
    const sheet = await openSheet();
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.keepIt }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await expectHeading({ name: 'Ben' });
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('does not offer to archive yourself', async () => {
    await seed();
    renderMembers();
    await manage('Ana');
    expect(await screen.findByRole('button', { name: en.common.archiveMember })).toBeDisabled();
    expect(screen.getByText(m.archive.self)).toBeVisible();
  });

  it('restores an archived member from the Archived list', async () => {
    await seed();
    renderMembers();
    await archive('Chloe');

    await userEvent.click(screen.getByRole('button', { name: m.archive.restoreShort('Chloe') }));
    expect(await screen.findByText(m.archive.restored('Chloe'))).toBeVisible();

    const events = await outboxEvents();
    expect(events.map((e) => e.type)).toEqual(['member.archived', 'member.restored']);
    await waitFor(() =>
      expect(screen.queryByRole('list', { name: m.archive.listLabel })).toBeNull(),
    );
    const active = screen.getByRole('list', { name: m.listLabel });
    expect(within(active).getByText('Chloe')).toBeVisible();
  });

  it('restores from the member screen', async () => {
    await seed();
    renderMembers();
    await archive('Ben');
    await manage('Ben');
    await userEvent.click(await screen.findByRole('button', { name: m.archive.restore }));
    expect(await screen.findByText(m.archive.restored('Ben'))).toBeVisible();
  });
});
