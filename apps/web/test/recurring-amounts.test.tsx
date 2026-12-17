import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import {
  currentStep,
  draftFromRecurring,
  evaluateRecurring,
  newRecurringDraft,
  type RecurringDraft,
  updateRecurring,
} from '../src/features/recurring';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { pickInSheet } from './date-sheet-support';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { postRun, rentPayload, saveBill, seedFlat, type Flat } from './recurring-support';

/*
 * Amount steps and varying bills (16 Dec, "Steps + Varies"): the form logic, the Amount card of
 * the editor, the bill list, and estimate runs in Expenses and on the expense detail.
 */

const r = en.recurring;
const a = r.form.amount;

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

function draftOf(g: Flat, over: Partial<RecurringDraft> = {}): RecurringDraft {
  return {
    ...newRecurringDraft({
      currency: 'GBP',
      date: '2026-01-15',
      payerId: g.ids.Ana as string,
      participantIds: Object.values(g.ids),
    }),
    title: 'Rent',
    amount: '900.00',
    ...over,
  };
}

const ctxOf = (g: Flat) => ({ groupMemberIds: Object.values(g.ids), livePresetIds: [] });

/** A varying bill with two real runs posted before it began to vary. */
async function varyingBill(g: Flat): Promise<string> {
  const id = await saveBill(g, { anchor_date: '2026-10-15' });
  await postRun(g, id, '2026-10-15');
  await postRun(g, id, '2026-11-15');
  const bill = (await loadState(g.groupId)).recurring[id];
  if (bill === undefined) throw new Error('no bill');
  await updateRecurring(g.who, id, bill.version, { ...bill.data, varies: true });
  return id;
}

describe('amount steps and varying bills in the form', () => {
  it('saves steps with the payer and split of the bill, and only in the Steps mode', async () => {
    const g = await seedFlat();
    const steps = [{ from: '2026-06-01', amount: '950.00' }];
    const out = evaluateRecurring(draftOf(g, { amountMode: 'steps', steps }), ctxOf(g));
    expect(out.valid).toBe(true);
    expect(out.payload?.amount).toBe(90000);
    expect(out.payload?.steps).toEqual([
      {
        from: '2026-06-01',
        amount: 95000,
        payer_member_id: g.ids.Ana,
        preset_id: null,
        split: out.payload?.split,
      },
    ]);
    const same = evaluateRecurring(draftOf(g, { amountMode: 'same', steps }), ctxOf(g));
    expect(same.payload).not.toHaveProperty('steps');
    expect(same.payload).not.toHaveProperty('varies');
  });

  it('names each problem of the steps', async () => {
    const g = await seedFlat();
    const error = (steps: RecurringDraft['steps']) =>
      evaluateRecurring(draftOf(g, { amountMode: 'steps', steps }), ctxOf(g)).stepsError;
    expect(error([{ from: '2026-06-01', amount: '' }])).toBe('amount');
    expect(error([{ from: '2026-01-15', amount: '1.00' }])).toBe('before');
    expect(error([{ from: '', amount: '1.00' }])).toBe('before');
    const twice = [
      { from: '2026-06-01', amount: '1.00' },
      { from: '2026-06-01', amount: '2.00' },
    ];
    expect(error(twice)).toBe('twice');
    expect(
      evaluateRecurring(draftOf(g, { amountMode: 'steps', steps: twice }), ctxOf(g)).valid,
    ).toBe(false);
  });

  it('saves a varying bill, and reads modes and steps back from a saved bill', async () => {
    const g = await seedFlat();
    const varies = evaluateRecurring(draftOf(g, { amountMode: 'varies' }), ctxOf(g));
    expect(varies.payload?.varies).toBe(true);
    expect(draftFromRecurring(rentPayload(g, { varies: true }) as never).amountMode).toBe('varies');
    expect(varies.payload).not.toHaveProperty('estimate_from');
    const direct = draftOf(g, { amountMode: 'varies', estimateFrom: 'amount' });
    expect(evaluateRecurring(direct, ctxOf(g)).payload).toMatchObject({
      varies: true,
      estimate_from: 'amount',
    });
    // Only a varying bill keeps the choice.
    const same = evaluateRecurring({ ...direct, amountMode: 'same' }, ctxOf(g)).payload;
    expect(same).not.toHaveProperty('estimate_from');
    const saved = rentPayload(g, { varies: true, estimate_from: 'amount' });
    expect(draftFromRecurring(saved as never).estimateFrom).toBe('amount');
    const stepped = draftFromRecurring({
      ...rentPayload(g),
      steps: [
        {
          from: '2026-06-01',
          amount: 95000,
          payer_member_id: g.ids.Ana,
          preset_id: null,
          split: null,
        },
      ],
    } as never);
    expect(stepped.amountMode).toBe('steps');
    expect(stepped.steps).toEqual([{ from: '2026-06-01', amount: '950.00' }]);
  });

  it('knows the step in force on a day', () => {
    const steps = [
      { from: '2026-03-01', amount: '1' },
      { from: '2026-09-01', amount: '2' },
    ];
    expect(currentStep(steps, '2026-02-28')).toBeNull();
    expect(currentStep(steps, '2026-03-01')).toBe(0);
    expect(currentStep(steps, '2026-12-04')).toBe(1);
  });
});

describe('the Amount card of the bill editor', () => {
  it('adds a step from today that the big amount edits, moves it, and saves it', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-01-15' });
    renderAt(`/more/recurring/${id}`);
    await userEvent.click(await screen.findByRole('tab', { name: a.modes.steps }));
    await userEvent.click(screen.getByRole('button', { name: a.addStep }));
    const steps = screen.getByRole('list', { name: a.stepsLabel });
    expect(within(steps).getByText(a.now)).toBeVisible();
    const hero = screen.getByLabelText(en.common.amount, { selector: 'input' });
    await userEvent.clear(hero);
    await userEvent.type(hero, '950.00');
    expect(screen.getByLabelText(a.stepAmount('4 Dec'))).toHaveValue('950.00');
    expect(screen.getByLabelText(a.stepAmount('15 Jan'))).toHaveValue('900.00');
    await userEvent.click(screen.getByRole('button', { name: /^From 4 Dec/ }));
    await pickInSheet(a.stepDate, '2026-06-01');
    await userEvent.click(screen.getByRole('button', { name: r.form.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    const events = await outboxEvents();
    expect(events.at(-1)).toMatchObject({
      type: 'recurring.updated',
      payload: { amount: 90000, steps: [{ from: '2026-06-01', amount: 95000 }] },
    });
  });

  it('shows the estimate of a varying bill from its last real bills', async () => {
    const g = await seedFlat();
    const id = await varyingBill(g);
    renderAt(`/more/recurring/${id}`);
    expect(await screen.findByRole('tab', { name: a.modes.varies })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByLabelText(r.form.amountEstimate, { selector: 'input' })).toBeVisible();
    expect(screen.getByText(a.estimateFrom(2))).toBeVisible();
    expect(screen.getByText(a.estimateHint)).toBeVisible();
  });

  it('counts a set amount, such as a Direct Debit, when the estimate comes from it', async () => {
    const g = await seedFlat();
    const id = await varyingBill(g);
    renderAt(`/more/recurring/${id}`);
    await userEvent.click(await screen.findByRole('tab', { name: a.sources.amount }));
    expect(screen.getByText(a.estimateSet)).toBeVisible();
    expect(screen.getByText(a.estimateSetHint)).toBeVisible();
    const hero = screen.getByLabelText(r.form.amountEstimate, { selector: 'input' });
    await userEvent.clear(hero);
    await userEvent.type(hero, '94.50');
    const panel = screen.getByRole('tabpanel', { name: a.sources.amount });
    expect(panel).toHaveTextContent('94.50');
    await userEvent.click(screen.getByRole('button', { name: r.form.save }));
    expect(await screen.findByText(r.saved('Rent'))).toBeVisible();
    const events = await outboxEvents();
    expect(events.at(-1)).toMatchObject({
      type: 'recurring.updated',
      payload: { amount: 9450, varies: true, estimate_from: 'amount' },
    });
  });
});

describe('bills and runs that vary', () => {
  it('lists a varying bill with ≈, its runs, and a stepped bill at today’s amount', async () => {
    const g = await seedFlat();
    await varyingBill(g);
    await saveBill(g, {
      title: 'Water',
      amount: 3000,
      anchor_date: '2026-01-19',
      steps: [
        {
          from: '2026-09-19',
          amount: 3460,
          payer_member_id: g.ids.Ana as string,
          preset_id: null,
          split: rentPayload(g).split,
        },
      ] as never,
    });
    renderAt('/more/recurring');
    const list = await screen.findByRole('list', { name: r.listLabel });
    const rent = within(list).getByRole('link', { name: /Rent/ });
    expect(rent).toHaveTextContent('Monthly · 15th · amount varies · 2 runs');
    expect(rent).toHaveTextContent('≈ £ 900.00');
    expect(within(list).getByRole('link', { name: /Water/ })).toHaveTextContent('£ 34.60');
  });

  it('shows an estimate run in Expenses and asks for the real bill on its detail', async () => {
    const g = await seedFlat();
    const id = await varyingBill(g);
    await postRun(g, id, '2026-12-15');
    const router = renderAt('/expenses');
    const estimate = await screen.findByRole('link', {
      name: new RegExp(en.expenses.list.rowEstimate),
    });
    expect(estimate).toHaveTextContent('≈ £ 900.00');
    expect(estimate).toHaveTextContent(en.expenses.list.rowEstimateUnder);
    expect(screen.getByText(/^\d+ expenses?, ≈ /)).toBeVisible();
    await userEvent.click(estimate);
    expect(await screen.findByText(r.estimateNote('rent', 2))).toBeVisible();
    expect(screen.getByRole('link', { name: r.detailLink('Rent') })).toHaveTextContent(
      r.repeatsLine('Rent', 'monthly', true),
    );
    await userEvent.click(screen.getByRole('link', { name: r.putRealBill }));
    // It opens Check the bill (17 Dec); a bill with no PDF is typed in by hand from there.
    expect(router.state.location.pathname).toMatch(/\/bill$/);
    await userEvent.click(await screen.findByRole('link', { name: en.billCheck.typeInstead }));
    expect(router.state.location.pathname).toMatch(/\/edit$/);
    // The real amount ends the estimate; the run stays a run of the bill.
    const amount = await screen.findByLabelText(en.common.amount, { selector: 'input' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '912.40');
    await userEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await vi.waitFor(async () => {
      const last = (await outboxEvents()).at(-1);
      expect(last).toMatchObject({
        type: 'expense.updated',
        payload: { amount: 91240, recurring_bill_id: id },
      });
      expect(last?.payload).not.toHaveProperty('estimate');
    });
  });
});
