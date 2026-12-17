import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { pauseRecurring, resumeRecurring } from '../src/features/recurring';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { pickFormDate, pickInSheet } from './date-sheet-support';
import { outboxEvents } from './expenses-support';
import { openEntry } from './activity-support';
import { resetAll, expectHeading, chooseOption } from './helpers';
import { postRun, saveBill, seedFlat } from './recurring-support';

const r = en.recurring;
const f = r.form;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-04T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  await resetAll();
});

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

const setDate = (label: string, value: string) => pickFormDate(value, label);

/** A new bill splits among nobody until people are added: + Everyone adds them all. */
async function fillBasics(title = 'Rent', amount = '900.00') {
  await userEvent.type(await screen.findByLabelText(en.common.description), title);
  await userEvent.type(screen.getByLabelText(en.common.amount, { selector: 'input' }), amount);
  await userEvent.click(screen.getByRole('button', { name: en.sheets.split.everyoneLabel }));
}

/** Opens a bill from the list: its editor holds Pause, Resume, and Delete. */
async function openBill(title: string) {
  await userEvent.click(await row(title));
}

async function row(title: string) {
  const list = await screen.findByRole('list', { name: r.listLabel });
  const found = within(list)
    .getAllByRole('link')
    .find((li) => li.textContent?.includes(title));
  if (found === undefined) throw new Error(`no row ${title}`);
  return found;
}

describe('recurring bill list', () => {
  it('is linked from More and offers New recurring bill as a row', async () => {
    await seedFlat();
    const router = renderAt('/more');
    await userEvent.click(await screen.findByRole('link', { name: r.title }));
    await expectHeading({ level: 1, name: r.title });
    expect(await screen.findByText(r.hint)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.common.newRecurringBill }));
    expect(router.state.location.pathname).toBe('/more/recurring/new');
  });

  it('shows title, amount, next run and status in one short row', async () => {
    const g = await seedFlat();
    await saveBill(g, { anchor_date: '2027-01-01' });
    renderAt('/more/recurring');
    const li = await row('Rent');
    expect(li).toHaveTextContent('Rent');
    expect(li).toHaveTextContent('£ 900.00');
    expect(li).toHaveTextContent('Next run: 1 Jan 2027');
    // A row is a link to the editor, with no buttons of its own.
    expect(within(li).queryAllByRole('button')).toHaveLength(0);
    expect(li).toHaveAttribute('href', expect.stringMatching(/^\/more\/recurring\/./));
  });

  it('computes the next run from the posted expenses, offline', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-09-15' });
    await postRun(g, id, '2026-09-15');
    await postRun(g, id, '2026-10-15');
    renderAt('/more/recurring');
    const li = await row('Rent');
    expect(li).toHaveTextContent(
      'Monthly · 15th · 2 runs since Sept 2026 · Next run: 15 Nov, added soon',
    );
  });

  it('shows ended and paused bills', async () => {
    const g = await seedFlat();
    const oldId = await saveBill(g, {
      title: 'Old',
      anchor_date: '2026-10-01',
      end_date: '2026-10-20',
    });
    await postRun(g, oldId, '2026-10-01');
    const id = await saveBill(g, { title: 'Gym', anchor_date: '2026-12-10' });
    const state = await loadState(g.groupId);
    const gym = state.recurring[id];
    if (gym === undefined) throw new Error('no bill');
    await pauseRecurring(g.who, gym);
    renderAt('/more/recurring');
    expect(await row('Old')).toHaveTextContent('Ended');
    expect(await row('Old')).toHaveTextContent('Monthly · 1st · 1 run since Oct 2026');
    expect(await row('Gym')).toHaveTextContent('Paused');
    expect(await row('Gym')).toHaveTextContent('none while paused');
  });

  it('pauses a bill with one tap', async () => {
    const g = await seedFlat();
    await saveBill(g, { anchor_date: '2027-01-01' });
    renderAt('/more/recurring');
    await openBill('Rent');
    await userEvent.click(await screen.findByRole('button', { name: r.row.pause('Rent') }));
    expect(await screen.findByText(r.paused('Rent'))).toBeVisible();
    const events = await outboxEvents();
    expect(events.map((e) => e.type)).toEqual(['recurring.created', 'recurring.paused']);
    expect(await row('Rent')).toHaveTextContent('Paused');
    await openBill('Rent');
    expect(await screen.findByRole('button', { name: r.row.resume('Rent') })).toBeVisible();
  });

  it('resumes from a date and says that earlier runs are skipped', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-09-15' });
    const state = await loadState(g.groupId);
    const bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    await pauseRecurring(g.who, bill);
    renderAt('/more/recurring');
    await openBill('Rent');
    await userEvent.click(await screen.findByRole('button', { name: r.row.resume('Rent') }));
    expect(await screen.findByText(r.resume.hint)).toBeVisible();
    await pickInSheet(r.resume.date, '2027-01-01');
    expect(await screen.findByText(r.resumed('Rent', '1 Jan 2027'))).toBeVisible();
    const events = await outboxEvents();
    expect(events.at(-1)).toMatchObject({
      type: 'recurring.resumed',
      payload: { resume_from: '2027-01-01' },
    });
    const li = await row('Rent');
    expect(li).toHaveTextContent('Next run: 15 Jan 2027');
    expect(li).toHaveTextContent('Skips runs before 1 Jan 2027');
  });

  it('deletes a bill after a confirm step', async () => {
    const g = await seedFlat();
    await saveBill(g);
    renderAt('/more/recurring');
    await openBill('Rent');
    await userEvent.click(await screen.findByRole('button', { name: r.row.remove('Rent') }));
    const sheet = await screen.findByRole('alertdialog', { name: r.confirmTitle });
    expect(sheet).toHaveTextContent(r.confirmBody);
    expect(sheet).toHaveTextContent('£ 900.00');
    await userEvent.click(within(sheet).getByRole('button', { name: en.common.keepIt }));
    expect(await outboxEvents()).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: r.row.remove('Rent') }));
    await userEvent.click(screen.getByRole('button', { name: r.confirmYes }));
    expect(await screen.findByText(r.deleted('Rent'))).toBeVisible();
    expect(screen.queryByRole('link', { name: /Rent/ })).toBeNull();
    expect((await outboxEvents()).at(-1)?.type).toBe('recurring.deleted');
  });
});

describe('recurring bill form', () => {
  it('shows the saved notice once, not again after leaving and coming back', async () => {
    await seedFlat();
    const router = renderAt('/more/recurring/new');
    await fillBasics();
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    await act(() => router.navigate('/more'));
    await act(() => router.navigate(-1));
    await expectHeading({ level: 1, name: r.title });
    expect(screen.queryByText(r.saved('Rent'))).toBeNull();
  });

  it('starts a new bill with nobody in the split and asks for someone on save', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    await userEvent.type(await screen.findByLabelText(en.common.description), 'Rent');
    await userEvent.type(screen.getByLabelText(en.common.amount, { selector: 'input' }), '900.00');
    expect(screen.getByRole('heading', { name: /split/i })).toBeVisible();
    expect(screen.queryByRole('list', { name: en.sheets.split.rows })).toBeNull();
    // The next dates show from the schedule alone, before anyone is in the split.
    expect(screen.getByRole('list', { name: f.previewLabel })).toBeVisible();
    const card = screen.getByRole('heading', { name: /split/i }).closest('section');
    expect(card).not.toHaveTextContent(en.expenses.split.errors.NO_PARTICIPANTS);
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(card).toHaveTextContent(en.expenses.split.errors.NO_PARTICIPANTS);
    expect(await outboxEvents()).toEqual([]);
    expect(screen.getByRole('button', { name: en.sheets.split.everyoneLabel })).toBeVisible();
  });

  it('creates a monthly bill and warns about past runs', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    await fillBasics();
    await setDate(f.anchor, '2026-09-15');
    expect(await screen.findByText(f.past(3))).toBeVisible();
    // Next dates start today, not in the past.
    const preview = screen.getByRole('list', { name: f.previewLabel });
    expect(
      within(preview)
        .getAllByRole('listitem')
        .map((x) => x.textContent),
    ).toEqual(['15 Dec 2026', '15 Jan 2027', '15 Feb 2027']);
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      type: 'recurring.created',
      entity_type: 'recurring',
      payload: {
        title: 'Rent',
        amount: 90000,
        currency: 'GBP',
        frequency: 'monthly',
        anchor_date: '2026-09-15',
        day_of_month: null,
        end_date: null,
        pro_rata: false,
        preset_id: null,
        split: { method: 'equal' },
      },
    });
  });

  it('offers the currency picker, hides the foreign hint for the group currency, and offers no item split', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    expect(
      await screen.findByRole('button', {
        name: en.currency.picker.openLabel('GBP British pound'),
      }),
    ).toBeEnabled();
    expect(screen.queryByText(f.foreignHint)).toBeNull();
    await fillBasics();
    const methods = await screen.findByRole('tablist', { name: en.common.splitMethod });
    expect(
      within(methods)
        .getAllByRole('tab')
        .map((x) => x.textContent),
    ).toEqual(['Equal', 'Shares', 'Exact']);
    // One payer: a bill stores one, so there is no Add a payer.
    expect(screen.queryByText(en.common.addAPayer)).toBeNull();
  });

  it('saves a Shares split and drops Exact when pro-rata is on', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    await fillBasics();
    await userEvent.click(screen.getByRole('switch', { name: f.proRata }));
    const methods = await screen.findByRole('tablist', { name: en.common.splitMethod });
    expect(
      within(methods)
        .getAllByRole('tab')
        .map((x) => x.textContent),
    ).toEqual(['Equal', 'Shares']);
    await userEvent.click(screen.getByRole('tab', { name: 'Shares' }));
    const ana = screen.getByLabelText(en.expenses.split.weightLabel('Ana'));
    await userEvent.clear(ana);
    await userEvent.type(ana, '50');
    await userEvent.clear(screen.getByLabelText(en.expenses.split.weightLabel('Ben')));
    await userEvent.type(screen.getByLabelText(en.expenses.split.weightLabel('Ben')), '30');
    await userEvent.clear(screen.getByLabelText(en.expenses.split.weightLabel('Chloe')));
    await userEvent.type(screen.getByLabelText(en.expenses.split.weightLabel('Chloe')), '20');
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      payload: { pro_rata: true, split: { method: 'weight' } },
    });
  });

  it('shows clear messages for bad fields and saves nothing', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    await userEvent.click(await screen.findByRole('button', { name: f.save }));
    expect(await screen.findByText(en.expenses.form.errors.title)).toBeVisible();
    expect(screen.getByText(f.fixErrors)).toBeVisible();
    expect(await outboxEvents()).toHaveLength(0);

    await fillBasics();
    await setDate(f.endDate, '2020-01-01');
    expect(await screen.findByText(f.errors.endBefore)).toBeVisible();
    expect(screen.getByLabelText(f.endDate)).toHaveAttribute('aria-invalid', 'true');
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(screen.getByLabelText(f.endDate)).toHaveFocus();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('saves a day of month and an end date, and Never clears the end', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    await fillBasics();
    await chooseOption(screen.getByLabelText(f.dayOfMonth), '31');
    await setDate(f.endDate, '2027-06-30');
    expect(screen.getByLabelText(f.endDate)).toHaveTextContent('30 Jun 2027');
    await userEvent.click(screen.getByLabelText(f.endDate));
    await userEvent.click(
      within(await screen.findByRole('dialog', { name: f.endDate })).getByRole('button', {
        name: f.never,
      }),
    );
    expect(screen.getByLabelText(f.endDate)).toHaveTextContent(f.never);
    await setDate(f.endDate, '2027-06-30');
    await userEvent.click(screen.getByRole('tab', { name: f.frequencies.weekly }));
    expect(screen.queryByLabelText(f.dayOfMonth)).toBeNull();
    await userEvent.click(screen.getByRole('tab', { name: f.frequencies.monthly }));
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      payload: { frequency: 'monthly', day_of_month: 31, end_date: '2027-06-30' },
    });
  });

  it('explains an exact split with pro-rata', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    await fillBasics();
    await userEvent.click(await screen.findByRole('tab', { name: 'Exact' }));
    await userEvent.click(screen.getByRole('switch', { name: f.proRata }));
    expect(await screen.findByText(r.issues.SPLIT_UNSUPPORTED)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('uses a preset as the split', async () => {
    const g = await seedFlat();
    const { createPreset } = await import('../src/features/presets');
    await createPreset(g.who, {
      name: 'Rent 50/30/20',
      split: {
        method: 'percent',
        inputs: {
          participants: [
            { member_id: g.ids.Ana as never, basis_points: 5000 },
            { member_id: g.ids.Ben as never, basis_points: 3000 },
            { member_id: g.ids.Chloe as never, basis_points: 2000 },
          ],
        },
      },
    });
    renderAt('/more/recurring/new');
    await fillBasics();
    await userEvent.click(screen.getByRole('button', { name: /^Preset:/ }));
    await userEvent.click(
      within(await screen.findByRole('group', { name: en.common.presets })).getByRole('button', {
        name: 'Rent 50/30/20',
      }),
    );
    expect(screen.getByText(f.presetNote('Rent 50/30/20'))).toBeVisible();
    // The preset's shares show in the split card.
    expect(screen.getByLabelText(en.expenses.split.weightLabel('Ana'))).toHaveValue('50');
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    const events = await outboxEvents();
    const created = events.find((e) => e.type === 'recurring.created');
    expect(created?.payload).toMatchObject({ split: null, preset_id: expect.any(String) });
  });

  it('makes the split its own when a preset split is changed', async () => {
    const g = await seedFlat();
    const { createPreset } = await import('../src/features/presets');
    const presetId = await createPreset(g.who, {
      name: 'Halves',
      split: {
        method: 'weight',
        inputs: {
          participants: [
            { member_id: g.ids.Ana as never, thousandths: 1000 },
            { member_id: g.ids.Ben as never, thousandths: 1000 },
          ],
        },
      },
    });
    const id = await saveBill(g, { preset_id: presetId as never, split: null });
    renderAt(`/more/recurring/${id}`);
    expect(await screen.findByText(f.presetNote('Halves'))).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: en.sheets.split.more('Ana') }));
    expect(screen.queryByText(f.presetNote('Halves'))).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    expect((await outboxEvents()).at(-1)?.payload).toMatchObject({
      preset_id: null,
      split: { method: 'weight' },
    });
  });

  it('edits a bill and sends recurring.updated', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2027-01-01' });
    renderAt(`/more/recurring/${id}`);
    const title = await screen.findByLabelText(en.common.description);
    expect(title).toHaveValue('Rent');
    expect(screen.getByLabelText(en.common.amount, { selector: 'input' })).toHaveValue('900.00');
    await userEvent.clear(title);
    await userEvent.type(title, 'Rent and bills');
    await userEvent.click(screen.getByRole('tab', { name: f.frequencies.yearly }));
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Rent and bills'))).toBeVisible();
    const events = await outboxEvents();
    expect(events.at(-1)).toMatchObject({
      type: 'recurring.updated',
      base_version: 1,
      payload: { title: 'Rent and bills', frequency: 'yearly' },
    });
  });

  it('says so for a bill that does not exist', async () => {
    await seedFlat();
    renderAt('/more/recurring/00000000-0000-7000-8000-0000000000ff');
    expect(await screen.findByText(f.notFound)).toBeVisible();
  });
});

describe('recurring bill in another currency', () => {
  it('saves a EUR bill in a GBP group with a one-line hint and no rate section', async () => {
    await seedFlat();
    renderAt('/more/recurring/new');
    await fillBasics('Gym', '40.00');
    await userEvent.click(
      screen.getByRole('button', { name: en.currency.picker.openLabel('GBP British pound') }),
    );
    await userEvent.type(
      screen.getByRole('combobox', { name: en.currency.picker.searchLabel }),
      'EUR',
    );
    await userEvent.click(
      await screen.findByRole('option', {
        name: en.currency.picker.optionLabel('€', 'EUR', 'Euro'),
      }),
    );
    expect(await screen.findByText(f.foreignHint)).toBeVisible();
    expect(f.foreignHint).toBe(
      'Each run uses the rate of its run date and is added when that rate is ready.',
    );
    // No rate section: no rate text, no own-rate field.
    expect(screen.queryByText(en.currency.rate.ownRate)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: f.save }));
    expect(await screen.findByText(r.saved('Gym'))).toBeVisible();
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      type: 'recurring.created',
      payload: { title: 'Gym', amount: 4000, currency: 'EUR' },
    });
    const li = await row('Gym');
    expect(li).toHaveTextContent('€ 40.00');
  });

  it('shows the amount of a saved EUR bill in euros and keeps the currency on edit', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { title: 'Gym', amount: 4000, currency: 'EUR' });
    renderAt(`/more/recurring/${id}`);
    expect(await screen.findByLabelText(en.common.amount, { selector: 'input' })).toHaveValue(
      '40.00',
    );
    expect(
      screen.getByRole('button', { name: en.currency.picker.openLabel('EUR Euro') }),
    ).toBeVisible();
    expect(screen.getByText(f.foreignHint)).toBeVisible();
  });
});

describe('expenses made by a bill', () => {
  it('shows a Recurring mark in the list and a link on the detail screen', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-10-01' });
    await postRun(g, id, '2026-10-01');
    const router = renderAt('/expenses');
    const link = await screen.findByRole('link', { name: /^Rent, / });
    // A grey repeat mark after the title (gap 62).
    expect(link.querySelector('.expense-row__head .expense-row__mark')).not.toBeNull();
    // The mark is hidden from screen readers, so the row label carries it.
    expect(link).toHaveAccessibleName(/, Recurring$/);
    await userEvent.click(link);
    const bill = await screen.findByRole('link', { name: r.detailLink('Rent') });
    expect(bill).toHaveAttribute('href', `/more/recurring/${id}`);
    await userEvent.click(bill);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/more/recurring/${id}`));
    expect(await screen.findByLabelText(en.common.description)).toHaveValue('Rent');
  });

  it('shows a plain mark when the bill is deleted', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-10-01' });
    await postRun(g, id, '2026-10-01');
    const bill = (await loadState(g.groupId)).recurring[id];
    if (bill === undefined) throw new Error('no bill');
    const { deleteRecurring } = await import('../src/features/recurring');
    await deleteRecurring(g.who, bill);
    renderAt('/expenses');
    await userEvent.click(await screen.findByRole('link', { name: /^Rent, / }));
    expect(await screen.findByText(r.markDeleted)).toBeVisible();
    expect(screen.queryByRole('link', { name: r.detailLink('Rent') })).toBeNull();
  });

  it('reads well in the activity log', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-10-01' });
    await postRun(g, id, '2026-10-01');
    const bill = (await loadState(g.groupId)).recurring[id];
    if (bill === undefined) throw new Error('no bill');
    await resumeRecurring(g.who, bill, '2026-11-01');
    renderAt('/activity');
    const posted = await openEntry('Balance added Rent');
    expect(posted).toHaveTextContent(en.activity.meta.recurring);
    expect(await openEntry('You set up the recurring bill Rent')).toBeVisible();
    expect(await openEntry('You resumed the recurring bill Rent')).toBeVisible();
  });
});
