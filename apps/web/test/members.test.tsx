import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { membersForSplit } from '../src/features/expenses/data';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { pickFormDate } from './date-sheet-support';
import { resetAll, expectHeading } from './helpers';
import { renderAt } from './render-at';
import { world, type Saved } from './world';

afterEach(resetAll);

const m = en.members;

/** Ana, Ben and Chloe. Dinner (20 Nov) names Chloe, and so does Early (before she joined). */
async function seedFlat(): Promise<Saved<string>> {
  return world()
    .expense({
      title: 'Dinner',
      date: '2025-11-20',
      payers: { Ana: 6000 },
      shares: { Ana: 2000, Ben: 2000, Chloe: 2000 },
    })
    .expense({
      title: 'Early',
      date: '2025-08-15',
      payers: { Ana: 2000 },
      shares: { Ana: 1000, Chloe: 1000 },
    })
    .expense({
      title: 'Cleaning',
      date: '2025-09-10',
      payers: { Ben: 1000 },
      shares: { Ben: 1000 },
    })
    .save();
}

async function manage(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: m.manage(name) }));
}

/** The add form is closed until "Add a member" at the top is pressed. */
async function openAdd() {
  await userEvent.click(await screen.findByRole('button', { name: en.common.addAMember }));
}

function setDate(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('members screen', () => {
  it('lists members with a status and marks this device', async () => {
    await seedFlat();
    renderAt('/more/members');
    const list = await screen.findByRole('list', { name: m.listLabel });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Ana');
    expect(rows[0]).toHaveTextContent(en.common.thisDevice);
    expect(rows[0]).toHaveTextContent(en.common.active);
    expect(rows[2]).toHaveTextContent('Chloe');
  });

  it("starts each row with the member's avatar in their tone, as on Balances", async () => {
    await seedFlat();
    renderAt('/more/members');
    const list = await screen.findByRole('list', { name: m.listLabel });
    const tones = within(list)
      .getAllByRole('listitem')
      .map((row) =>
        row.querySelector('.member-avatar[aria-hidden="true"]')?.getAttribute('data-tone'),
      );
    // Join order picks the tone (memberTones), so a member keeps one colour on every screen.
    expect(tones).toEqual(['0', '1', '2']);
    // Decorative: the button is still named by the member alone.
    expect(screen.getByRole('button', { name: m.manage('Ben') })).toBeInTheDocument();
  });

  it('adds a member who moves in on a chosen date', async () => {
    await seedFlat();
    renderAt('/more/members');
    await openAdd();
    await userEvent.type(await screen.findByLabelText(en.common.name), 'Dan');
    setDate(en.common.joinDate, '2025-11-16');
    await userEvent.click(screen.getByRole('button', { name: m.add.submit }));

    expect(await screen.findByText(m.add.added('Dan'))).toBeVisible();
    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'member.added',
      payload: { name: 'Dan', periods: [{ join_date: '2025-11-16', leave_date: null }] },
    });
    // The list reloads the group state after the save.
    await waitFor(() =>
      expect(screen.getByRole('list', { name: m.listLabel })).toHaveTextContent('Dan'),
    );
  });

  it('refuses an empty name and a name that a member already has', async () => {
    await seedFlat();
    renderAt('/more/members');
    await openAdd();
    await userEvent.click(await screen.findByRole('button', { name: m.add.submit }));
    const field = screen.getByLabelText(en.common.name);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(m.add.errorName(100))).toBeVisible();

    await userEvent.type(field, ' chloe ');
    expect(screen.getByText(m.add.errorDuplicate)).toBeVisible();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('warns, but does not block, when a new name looks like a member name', async () => {
    await seedFlat();
    renderAt('/more/members');
    await openAdd();
    await userEvent.type(await screen.findByLabelText(en.common.name), 'Chl0e');
    expect(screen.getByText(m.add.lookAlike('Chloe'))).toBeVisible();
    expect(screen.queryByText(m.add.errorDuplicate)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: m.add.submit }));
    expect(await screen.findByText(m.add.added('Chl0e'))).toBeVisible();
    expect(await outboxEvents()).toHaveLength(1);
  });

  it('warns in the rename form too', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Ben');
    const field = await screen.findByLabelText(en.common.name);
    expect(screen.queryByText(m.add.lookAlike('Ana'))).toBeNull();
    await userEvent.clear(field);
    await userEvent.type(field, 'Аna');
    expect(screen.getByText(m.add.lookAlike('Ana'))).toBeVisible();
  });

  it('renames a member with member.updated and keeps the payment handles', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Ben');
    const field = await screen.findByLabelText(en.common.name);
    await userEvent.clear(field);
    await userEvent.type(field, 'Benjamin');
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));

    expect(await screen.findByText(m.detail.renamed('Benjamin'))).toBeVisible();
    // Saved: nothing is left to save, so the footer's Save goes.
    await waitFor(() => expect(screen.queryByRole('button', { name: en.common.save })).toBeNull());
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      type: 'member.updated',
      base_version: 1,
      payload: { name: 'Benjamin', payment_handles: [] },
    });
  });

  it('sets a last day: shows the balance and the flagged expenses before it saves', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Chloe');
    await pickFormDate('2025-11-15', m.detail.leaveLabel);

    // The picked day waits in its row for the footer's Save, like a typed name.
    expect(screen.getByLabelText(m.detail.leaveLabel)).toHaveTextContent('15 Nov');
    expect(screen.queryByRole('heading', { name: m.impact.title })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));

    // Confirm step: nothing is saved yet.
    await expectHeading({ name: m.impact.title });
    expect(await outboxEvents()).toHaveLength(0);
    expect(screen.getByText(m.impact.owes('Chloe', '£ 30.00'))).toBeVisible();
    // Dinner becomes outside her days because of this change. Early was outside before.
    const newly = screen.getByRole('heading', { name: m.impact.newlyOutside('Chloe') });
    expect(within(newly.parentElement as HTMLElement).getByText(/^Dinner, 20 Nov/)).toBeVisible();
    const earlier = screen.getByRole('heading', { name: m.impact.alreadyOutside('Chloe') });
    expect(within(earlier.parentElement as HTMLElement).getByText(/^Early, 15 Aug/)).toBeVisible();
    expect(screen.getByText(m.impact.historyNote)).toBeVisible();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.indexOf(m.impact.newlyOutside('Chloe'))).toBeLessThan(
      headings.indexOf(m.impact.alreadyOutside('Chloe')),
    );

    await userEvent.click(screen.getByRole('button', { name: m.impact.confirm }));
    expect(await screen.findByText(m.impact.saved('Chloe'))).toBeVisible();
    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'member.period_changed',
      payload: { periods: [{ join_date: '2025-09-01', leave_date: '2025-11-15' }] },
    });
    await waitFor(() =>
      expect(screen.getByRole('list', { name: m.listLabel })).toHaveTextContent(
        /Left\. Last day 15 Nov/,
      ),
    );
  });

  it('moves the join date back, so the member is offered on an earlier expense', async () => {
    const { groupId, ids } = await seedFlat();
    renderAt('/more/members');
    await manage('Chloe');
    expect(screen.getByLabelText(en.common.joinDate)).toHaveTextContent('1 Sep');
    await pickFormDate('2025-08-10', en.common.joinDate);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));

    await expectHeading({ name: m.impact.title });
    expect(screen.getByText(m.impact.joinsEarlier('Chloe'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: m.impact.confirm }));
    await screen.findByText(m.impact.saved('Chloe'));

    // One change of dates, and no expense is touched.
    expect(await outboxEvents()).toMatchObject([
      {
        type: 'member.period_changed',
        payload: { periods: [{ join_date: '2025-08-10', leave_date: null }] },
      },
    ]);
    const offered = membersForSplit(await loadState(groupId), '2025-08-15', []);
    expect(offered.map((x) => x.id)).toContain(ids.Chloe);
  });

  it('lists the expenses left outside when the join date moves later', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Chloe');
    await pickFormDate('2025-11-25', en.common.joinDate);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));

    const newly = await screen.findByRole('heading', { name: m.impact.newlyOutside('Chloe') });
    expect(within(newly.parentElement as HTMLElement).getByText(/^Dinner, 20 Nov/)).toBeVisible();
    expect(screen.queryByText(m.impact.joinsEarlier('Chloe'))).toBeNull();
  });

  it('saves a join date and a last day picked together', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Chloe');
    await pickFormDate('2025-08-10', en.common.joinDate);
    await pickFormDate('2025-11-30', m.detail.leaveLabel);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    await userEvent.click(await screen.findByRole('button', { name: m.impact.confirm }));
    await screen.findByText(m.impact.saved('Chloe'));
    expect(await outboxEvents()).toMatchObject([
      { payload: { periods: [{ join_date: '2025-08-10', leave_date: '2025-11-30' }] } },
    ]);
  });

  it('says that no expense is affected when a leave touches none', async () => {
    await world({ members: ['Ana', 'Ben'] }).save();
    renderAt('/more/members');
    await manage('Ben');
    await pickFormDate('2025-12-31', m.detail.leaveLabel);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    expect(await screen.findByText(m.impact.none)).toBeVisible();
    expect(screen.queryByText(/still owes|still owed/)).toBeNull();
  });

  it('shows a clear message for a roster error and does not move on', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Chloe');
    await pickFormDate('2025-08-01', m.detail.leaveLabel);
    const field = screen.getByLabelText(m.detail.leaveLabel);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(m.errors.LEAVE_BEFORE_JOIN)).toBeVisible();
    expect(screen.queryByRole('heading', { name: m.impact.title })).toBeNull();
  });

  it('lets a member who left move back in, and rejects overlapping dates', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Chloe');
    await pickFormDate('2025-11-15', m.detail.leaveLabel);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    await userEvent.click(await screen.findByRole('button', { name: m.impact.confirm }));
    await screen.findByText(m.impact.saved('Chloe'));

    await manage('Chloe');
    expect(screen.getByLabelText(m.detail.rejoinLabel)).toHaveTextContent(m.detail.notSet);
    await pickFormDate('2025-11-10', m.detail.rejoinLabel);
    expect(screen.getByText(m.errors.PERIODS_OVERLAP)).toBeVisible();

    await pickFormDate('2026-01-05', m.detail.rejoinLabel);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    expect(await screen.findByText(/^Chloe will be active again from 5 Jan/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: m.impact.confirm }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const events = await outboxEvents();
    expect(events[1]).toMatchObject({
      type: 'member.period_changed',
      payload: {
        periods: [
          { join_date: '2025-09-01', leave_date: '2025-11-15' },
          { join_date: '2026-01-05', leave_date: null },
        ],
      },
    });
  });

  it('changes and removes a last day that is already set', async () => {
    await seedFlat();
    renderAt('/more/members');
    await manage('Chloe');
    await pickFormDate('2025-11-15', m.detail.leaveLabel);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    await userEvent.click(await screen.findByRole('button', { name: m.impact.confirm }));
    await screen.findByText(m.impact.saved('Chloe'));

    await manage('Chloe');
    expect(screen.getByLabelText(m.detail.leaveLabel)).toHaveTextContent('15 Nov');
    await pickFormDate('2025-08-01', m.detail.leaveLabel);
    expect(screen.getByText(m.errors.LEAVE_BEFORE_JOIN)).toBeVisible();

    await pickFormDate('2025-12-20', m.detail.leaveLabel);
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    expect(
      await screen.findByText(/^Chloe will be active up to and including 20 Dec/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: m.impact.confirm }));
    await screen.findByText(m.impact.saved('Chloe'));

    await manage('Chloe');
    await userEvent.click(screen.getByLabelText(m.detail.leaveLabel));
    const sheet = await screen.findByRole('dialog', { name: m.detail.leaveLabel });
    await userEvent.click(within(sheet).getByRole('button', { name: m.detail.removeLeave }));
    await userEvent.click(screen.getByRole('button', { name: en.common.save }));
    expect(await screen.findByText(m.impact.leaveRemoved('Chloe'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: m.impact.confirm }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(3));
    const events = await outboxEvents();
    expect(events[1]).toMatchObject({
      payload: { periods: [{ join_date: '2025-09-01', leave_date: '2025-12-20' }] },
    });
    expect(events[2]).toMatchObject({
      type: 'member.period_changed',
      payload: { periods: [{ join_date: '2025-09-01', leave_date: null }] },
    });
    await manage('Chloe');
    expect(screen.getByLabelText(m.detail.leaveLabel)).toHaveTextContent(m.detail.notSet);
  });
});

describe('a big roster', () => {
  const names = Array.from({ length: 14 }, (_, i) => `Member${String(i + 1).padStart(2, '0')}`);

  it('opens a member with one tap on the row, with Add a member as the row after the list', async () => {
    await seedFlat();
    renderAt('/more/members');
    const add = await screen.findByRole('button', { name: en.common.addAMember });
    const list = screen.getByRole('list', { name: m.listLabel });
    expect(list.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The row is the button: no second Manage button inside it.
    const row = within(list).getAllByRole('listitem')[1]!;
    expect(within(row).getAllByRole('button')).toHaveLength(1);
    expect(screen.queryByLabelText(en.common.findAMember)).not.toBeInTheDocument();
  });

  it('filters by name when there are more than twelve members', async () => {
    await world({ members: names }).save();
    renderAt('/more/members');
    const filter = await screen.findByLabelText(en.common.findAMember);
    const list = screen.getByRole('list', { name: m.listLabel });
    expect(within(list).getAllByRole('listitem')).toHaveLength(14);
    await userEvent.type(filter, ' member1 ');
    // Member10 to Member14, and Member01 does not match.
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    await userEvent.clear(filter);
    await userEvent.type(filter, 'nobody');
    expect(within(list).queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByText(en.common.noMatch)).toBeVisible();
  });

  it('has no filter for twelve members', async () => {
    await world({ members: names.slice(0, 12) }).save();
    renderAt('/more/members');
    await screen.findByRole('button', { name: en.common.addAMember });
    expect(screen.queryByLabelText(en.common.findAMember)).not.toBeInTheDocument();
  });
});

describe('Who are you with a big group', () => {
  const names = Array.from({ length: 14 }, (_, i) => `Member${String(i + 1).padStart(2, '0')}`);
  const w = en.screens.whoAreYou;

  it('filters the member list by name, and shows the chevron icon, not a ">"', async () => {
    await world({ members: names }).save();
    renderAt('/who', { change: true });
    const filter = await screen.findByLabelText(w.filterLabel);
    const list = screen.getByRole('list', { name: en.common.members });
    expect(within(list).getAllByRole('listitem')).toHaveLength(14);
    expect(list).not.toHaveTextContent('>');
    expect(list.querySelector('svg.person-row__chevron')).not.toBeNull();
    await userEvent.type(filter, 'member07');
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
  });

  it('with no match, offers to add the typed name and opens the card filled in', async () => {
    await world({ members: names }).save();
    renderAt('/who', { change: true });
    const filter = await screen.findByLabelText(w.filterLabel);
    await userEvent.type(filter, 'rui');
    expect(screen.getByText(w.filterNone('rui'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: w.addNamedLabel('Rui') }));
    expect(screen.getByLabelText(en.common.yourName)).toHaveValue('Rui');
  });

  it('from Members: marks this device, says who you are, and goes back to Members', async () => {
    await world({ members: names.slice(0, 3) }).save();
    renderAt('/who', { change: true });
    const list = await screen.findByRole('list', { name: en.common.members });
    expect(screen.getByText(w.changeEyebrow)).toBeVisible();
    expect(screen.getByText(w.footChange)).toBeVisible();
    expect(within(list).getAllByText(en.common.thisDevice)).toHaveLength(1);
    expect(screen.getByRole('link', { name: en.common.members })).toHaveAttribute(
      'href',
      '/more/members',
    );
  });

  it('has no filter for a small group', async () => {
    await world({ members: names.slice(0, 3) }).save();
    renderAt('/who', { change: true });
    await screen.findByRole('list', { name: en.common.members });
    expect(screen.queryByLabelText(w.filterLabel)).not.toBeInTheDocument();
  });
});
