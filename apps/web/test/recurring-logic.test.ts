import { afterEach, describe, expect, it } from 'vitest';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import {
  RecurringInvalidError,
  billOfExpense,
  billSchedule,
  createRecurring,
  deleteRecurring,
  describeSchedule,
  draftFromRecurring,
  billRuleProblem,
  evaluateRecurring,
  lastPostedRun,
  liveBills,
  newRecurringDraft,
  ordinal,
  pastRuns,
  pauseRecurring,
  previewDates,
  resumeRecurring,
  updateRecurring,
  type RecurringDraft,
} from '../src/features/recurring';
import { loadState } from '../src/group/local';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { postRun, rentPayload, saveBill, seedFlat, type Flat } from './recurring-support';

afterEach(resetAll);

const TODAY = '2026-12-04';

function ctxOf(g: Flat) {
  return { groupMemberIds: Object.values(g.ids), livePresetIds: [] };
}

function draftOf(g: Flat, over: Partial<RecurringDraft> = {}): RecurringDraft {
  return {
    ...newRecurringDraft({
      currency: 'GBP',
      date: '2026-12-01',
      payerId: g.ids.Ana as string,
      participantIds: Object.values(g.ids),
    }),
    title: 'Rent',
    amount: '900.00',
    ...over,
  };
}

describe('schedule in words', () => {
  it('writes ordinals and each frequency', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal)).toEqual([
      '1st',
      '2nd',
      '3rd',
      '4th',
      '11th',
      '12th',
      '13th',
      '21st',
      '22nd',
      '23rd',
      '31st',
    ]);
    const base = { anchor_date: '2026-12-04', day_of_month: null } as const;
    expect(describeSchedule({ ...base, frequency: 'monthly' })).toBe('Every month on the 4th');
    expect(describeSchedule({ ...base, frequency: 'weekly' })).toBe('Every week on Friday');
    expect(describeSchedule({ ...base, frequency: 'yearly' })).toBe(
      'Every year on the 4th of December',
    );
    expect(describeSchedule({ ...base, frequency: 'monthly', day_of_month: 31 })).toBe(
      'Every month on the 31st (last day of shorter months)',
    );
    expect(describeSchedule({ ...base, frequency: 'monthly', day_of_month: 1 })).toBe(
      'Every month on the 1st',
    );
  });
});

describe('evaluateRecurring', () => {
  it('builds a valid bill payload', async () => {
    const g = await seedFlat();
    const out = evaluateRecurring(draftOf(g, { dayOfMonth: '15' }), ctxOf(g));
    expect(out.valid).toBe(true);
    expect(out.payload).toMatchObject({
      title: 'Rent',
      amount: 90000,
      currency: 'GBP',
      frequency: 'monthly',
      anchor_date: '2026-12-01',
      day_of_month: 15,
      end_date: null,
      pro_rata: false,
      preset_id: null,
      split: { method: 'equal' },
    });
  });

  it('ignores the day of month for a weekly bill', async () => {
    const g = await seedFlat();
    const out = evaluateRecurring(draftOf(g, { frequency: 'weekly', dayOfMonth: '15' }), ctxOf(g));
    expect(out.payload?.day_of_month).toBeNull();
  });

  it('flags each bad field', async () => {
    const g = await seedFlat();
    const ctx = ctxOf(g);
    expect(evaluateRecurring(draftOf(g, { amount: '' }), ctx).amountError?.error).toBe('empty');
    expect(evaluateRecurring(draftOf(g, { title: '  ' }), ctx).titleError).toBe('title');
    expect(evaluateRecurring(draftOf(g, { anchor: '' }), ctx).anchorError).toBe(true);
    expect(evaluateRecurring(draftOf(g, { dayOfMonth: '32' }), ctx).dayError).toBe('invalid');
    expect(evaluateRecurring(draftOf(g, { dayOfMonth: '0' }), ctx).dayError).toBe('invalid');
    expect(evaluateRecurring(draftOf(g, { endDate: '2026-11-30' }), ctx).endError).toBe('before');
    expect(evaluateRecurring(draftOf(g, { endDate: 'x' }), ctx).endError).toBe('invalid');
    expect(evaluateRecurring(draftOf(g, { payerId: 'nobody' }), ctx).payerError).toBe(true);
    const bad = evaluateRecurring(draftOf(g, { endDate: '2026-11-30' }), ctx);
    expect(bad.valid).toBe(false);
    expect(bad.payload).toBeNull();
  });

  it('refuses an exact split with pro-rata and an item split', async () => {
    const g = await seedFlat();
    const base = draftOf(g);
    const exact = {
      ...base.split,
      method: 'exact' as const,
      exact: Object.fromEntries(Object.values(g.ids).map((id) => [id, '300.00'])),
    };
    const ok = evaluateRecurring({ ...base, split: exact }, ctxOf(g));
    expect(ok.valid).toBe(true);
    expect(ok.payload?.split?.method).toBe('exact');
    const proRata = evaluateRecurring({ ...base, split: exact, proRata: true }, ctxOf(g));
    expect(proRata.valid).toBe(false);
    expect(proRata.ruleError).toBe('SPLIT_UNSUPPORTED');
    const item = evaluateRecurring({ ...base, split: { ...base.split, method: 'item' } }, ctxOf(g));
    expect(item.valid).toBe(false);
  });

  it('needs shares that add up for an exact split and a live preset', async () => {
    const g = await seedFlat();
    const base = draftOf(g);
    const exact = {
      ...base.split,
      method: 'exact' as const,
      exact: Object.fromEntries(Object.values(g.ids).map((id) => [id, '100.00'])),
    };
    expect(evaluateRecurring({ ...base, split: exact }, ctxOf(g)).valid).toBe(false);
    const missing = evaluateRecurring({ ...base, presetId: 'gone' }, ctxOf(g));
    expect(missing.presetError).toBe(true);
    expect(missing.valid).toBe(false);
  });

  it('accepts a bill in another currency and parses the amount with its minor units', async () => {
    const g = await seedFlat();
    const eur = evaluateRecurring(draftOf(g, { currency: 'EUR', amount: '40.50' }), ctxOf(g));
    expect(eur.valid).toBe(true);
    expect(eur.payload).toMatchObject({ currency: 'EUR', amount: 4050 });
    expect(eur.ruleError).toBeNull();
    // JPY has no minor unit: the amount text follows the bill currency, not the group currency.
    expect(
      evaluateRecurring(draftOf(g, { currency: 'JPY', amount: '4800' }), ctxOf(g)).payload,
    ).toMatchObject({ currency: 'JPY', amount: 4800 });
    expect(billRuleProblem(rentPayload(g, { currency: 'EUR' }))).toBeNull();
  });

  it('keeps the currency when a saved bill opens in the form', async () => {
    const g = await seedFlat();
    const payload = rentPayload(g, { currency: 'EUR', amount: 4000 });
    const draft = draftFromRecurring(payload);
    expect(draft).toMatchObject({ currency: 'EUR', amount: '40.00' });
    expect(evaluateRecurring(draft, ctxOf(g)).payload).toEqual(payload);
  });

  it('round trips a saved bill through the draft', async () => {
    const g = await seedFlat();
    const payload = rentPayload(g, { day_of_month: 31, end_date: '2027-12-31', pro_rata: true });
    const out = evaluateRecurring(draftFromRecurring(payload), ctxOf(g));
    expect(out.payload).toEqual(payload);
  });
});

describe('recurring actions', () => {
  it('queues created, updated, paused, resumed and deleted events', async () => {
    const g = await seedFlat();
    const id = await saveBill(g);
    let bill = (await loadState(g.groupId)).recurring[id];
    if (bill === undefined) throw new Error('no bill');
    expect(bill).toMatchObject({ paused: false, deleted: false, version: 1 });

    await updateRecurring(g.who, id, bill.version, rentPayload(g, { title: 'Rent 2' }));
    bill = (await loadState(g.groupId)).recurring[id];
    expect(bill?.data.title).toBe('Rent 2');
    if (bill === undefined) throw new Error('no bill');

    await pauseRecurring(g.who, bill);
    bill = (await loadState(g.groupId)).recurring[id];
    expect(bill?.paused).toBe(true);
    if (bill === undefined) throw new Error('no bill');

    await resumeRecurring(g.who, bill, '2027-01-01');
    bill = (await loadState(g.groupId)).recurring[id];
    expect(bill).toMatchObject({ paused: false, resumeFrom: '2027-01-01' });
    if (bill === undefined) throw new Error('no bill');

    await deleteRecurring(g.who, bill);
    expect(liveBills(await loadState(g.groupId))).toHaveLength(0);

    const events = await outboxEvents();
    expect(events.map((e) => e.type)).toEqual([
      'recurring.created',
      'recurring.updated',
      'recurring.paused',
      'recurring.resumed',
      'recurring.deleted',
    ]);
    expect(events[3]?.payload).toEqual({ resume_from: '2027-01-01' });
    expect(events.every((e) => e.author_kind === 'member')).toBe(true);
  });

  it('refuses a bill that core cannot post, and queues a bill in another currency', async () => {
    const g = await seedFlat();
    const item = rentPayload(g, { split: { method: 'item', inputs: { items: [] } } as never });
    await expect(createRecurring(g.who, item)).rejects.toBeInstanceOf(RecurringInvalidError);
    expect(await outboxEvents()).toHaveLength(0);
    await createRecurring(g.who, rentPayload(g, { currency: 'EUR' }));
    expect(await outboxEvents()).toHaveLength(1);
  });
});

describe('schedule from local state', () => {
  it('lists the next three dates with no network', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2027-01-31' });
    const state = await loadState(g.groupId);
    const bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    expect(billSchedule(state, bill, TODAY)).toEqual({
      status: 'active',
      next: '2027-01-31',
      upcoming: ['2027-01-31', '2027-02-28', '2027-03-31'],
      due: false,
      broken: false,
    });
  });

  it('takes the last posted run from the expenses, so the next one follows it', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-09-15' });
    await postRun(g, id, '2026-09-15');
    await postRun(g, id, '2026-10-15');
    const state = await loadState(g.groupId);
    expect(lastPostedRun(state, id)).toBe('2026-10-15');
    const bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    const out = billSchedule(state, bill, TODAY);
    // 15 Nov is due and not posted yet: it is the next run.
    expect(out).toMatchObject({ status: 'active', next: '2026-11-15', due: true });
    expect(out.upcoming).toEqual(['2026-11-15', '2026-12-15', '2027-01-15']);
  });

  it('shows paused, a resume date that skips runs, and an ended bill', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-09-15', end_date: '2027-01-20' });
    let state = await loadState(g.groupId);
    let bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    await pauseRecurring(g.who, bill);
    state = await loadState(g.groupId);
    bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    expect(billSchedule(state, bill, TODAY)).toMatchObject({ status: 'paused', next: null });

    await resumeRecurring(g.who, bill, '2027-01-01');
    state = await loadState(g.groupId);
    bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    expect(billSchedule(state, bill, TODAY)).toMatchObject({
      status: 'active',
      next: '2027-01-15',
      upcoming: ['2027-01-15'],
    });
    expect(billSchedule(state, bill, TODAY).due).toBe(false);

    await postRun(g, id, '2027-01-15');
    state = await loadState(g.groupId);
    bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    expect(billSchedule(state, bill, TODAY)).toMatchObject({ status: 'ended', next: null });
  });

  it('counts past runs with the worker cap', async () => {
    const g = await seedFlat();
    const payload = rentPayload(g, { anchor_date: '2026-09-15' });
    const none = { paused: false, resumeFrom: null };
    expect(pastRuns(payload, none, null, TODAY)).toEqual({ count: 3, capped: false });
    expect(pastRuns(payload, none, '2026-10-15', TODAY)).toEqual({ count: 1, capped: false });
    expect(pastRuns(payload, { paused: true, resumeFrom: null }, null, TODAY).count).toBe(0);
    const weekly = rentPayload(g, { frequency: 'weekly', anchor_date: '2019-01-01' });
    const many = pastRuns(weekly, none, null, TODAY);
    expect(many.count).toBe(MAX_RECURRING_CATCH_UP);
    expect(many.capped).toBe(true);
  });

  it('previews dates from today', async () => {
    const g = await seedFlat();
    const payload = rentPayload(g, { anchor_date: '2026-09-15' });
    expect(previewDates(payload, null, TODAY)).toEqual(['2026-12-15', '2027-01-15', '2027-02-15']);
  });
});

describe('expense link to a bill', () => {
  it('finds the bill of a posted expense, live or deleted', async () => {
    const g = await seedFlat();
    const id = await saveBill(g, { anchor_date: '2026-10-01' });
    await postRun(g, id, '2026-10-01');
    let state = await loadState(g.groupId);
    const expense = Object.values(state.expenses)[0];
    if (expense === undefined) throw new Error('no expense');
    expect(billOfExpense(state, expense)).toEqual({ id, title: 'Rent' });
    const bill = state.recurring[id];
    if (bill === undefined) throw new Error('no bill');
    await deleteRecurring(g.who, bill);
    state = await loadState(g.groupId);
    expect(billOfExpense(state, expense)).toEqual({ id, title: null });
  });
});
