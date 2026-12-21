import { afterEach, describe, expect, it } from 'vitest';
import type { PresetIssue } from '@balance/core';
import type { ItemInputs } from '../src/features/receipt-assign/model';
import { extraRows } from '../src/features/receipt-assign/extras';
import {
  billEstimate,
  RecurringInvalidError,
  recurringSaveError,
  runPreview,
  saveRecurring,
} from '../src/features/recurring';
import { PresetInvalidError, presetIssueMessage, presetSaveError } from '../src/features/presets';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { postRun, rentPayload, saveBill } from './recurring-support';
import { world } from './world';

afterEach(resetAll);

const TODAY = '2026-12-04';

describe('extra rows of a receipt', () => {
  it('gives two fees with no name keys of their own', () => {
    const fee = { amount: 100, split: { mode: 'proportional' as const } };
    const inputs: ItemInputs = {
      discount: 50,
      tax: 0,
      tax_included: false,
      tip: 20,
      items: [],
      fees: [fee, fee],
    };

    const rows = extraRows(inputs, 'GBP', { ...en.receipt.assign });

    expect(rows.map((r) => r.label)).toEqual([
      en.receipt.assign.discount,
      en.receipt.assign.service,
      en.receipt.assign.service,
      en.receipt.assign.tip,
    ]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });
});

describe('estimate of a varying bill', () => {
  it('counts the set amount when the estimate comes from it', async () => {
    const g = await world().save();
    const state = await loadState(g.groupId);

    expect(billEstimate(state, undefined, 'amount', 4200, TODAY)).toEqual({
      amount: 4200,
      from: 0,
    });
  });

  it('falls back to the amount while a bill has no runs', async () => {
    const g = await world().save();
    const id = await saveBill(g, { anchor_date: '2026-09-15' });
    const state = await loadState(g.groupId);

    expect(billEstimate(state, state.recurring[id], 'recent', 4200, TODAY)).toEqual({
      amount: 4200,
      from: 0,
    });
  });
});

describe('run preview of the bill editor', () => {
  it('shows nothing while the schedule is not valid', async () => {
    const g = await world().save();
    const state = await loadState(g.groupId);

    const bill = { rule: null, payload: null, total: null };
    const draft = { amountMode: 'same', estimateFrom: 'recent' } as const;

    expect(runPreview(state, bill, draft, undefined, TODAY)).toEqual({ past: null, runs: [] });
  });

  it('counts the runs after the last posted one, each with the amount of its date', async () => {
    const g = await world().save();
    const id = await saveBill(g, { anchor_date: '2026-09-15' });
    await postRun(g, id, '2026-10-15');
    const state = await loadState(g.groupId);
    const base = rentPayload(g);
    const payload = rentPayload(g, {
      anchor_date: '2026-09-15',
      steps: [
        {
          from: '2027-02-01',
          amount: 95_000,
          payer_member_id: base.payer_member_id,
          preset_id: base.preset_id,
          split: base.split,
        },
      ],
    });
    const evaluation = { rule: payload, payload, total: payload.amount };
    const draft = { amountMode: 'steps', estimateFrom: 'recent' } as const;

    const preview = runPreview(state, evaluation, draft, state.recurring[id], TODAY);

    expect(preview).toEqual({
      past: { count: 1, capped: false },
      runs: [
        { date: '2026-12-15', amount: payload.amount },
        { date: '2027-01-15', amount: payload.amount },
        { date: '2027-02-15', amount: 95_000 },
      ],
    });
  });
});

describe('save of the bill editor', () => {
  it('creates a bill when it opened with none, and edits the one it opened with', async () => {
    const g = await world().save();
    const id = await saveBill(g, { anchor_date: '2026-09-15' });
    const state = await loadState(g.groupId);
    const bill = state.recurring[id];
    expect(bill).toBeDefined();

    await saveRecurring(g.who, undefined, rentPayload(g, { title: 'Water' }));
    await saveRecurring(g.who, bill, rentPayload(g, { title: 'Rent and bins' }));

    const types = (await outboxEvents()).slice(-2).map((e) => e.type);
    expect(types).toEqual(['recurring.created', 'recurring.updated']);
  });
});

describe('save errors', () => {
  it('names the reason core gives for a bill, and "not saved" for anything else', () => {
    const error = new RecurringInvalidError('RULE_INVALID');

    expect(recurringSaveError(error)).toBe(en.recurring.issues.RULE_INVALID);
    expect(recurringSaveError(new Error('disk full'))).toBe(en.common.changeNotSaved);
  });

  it('names the reason core gives for a preset, and "not saved" for anything else', () => {
    const issue: PresetIssue = { code: 'NO_ACTIVE_MEMBERS', message: 'none', memberId: null };

    expect(presetSaveError(new PresetInvalidError(issue))).toBe(presetIssueMessage(issue));
    expect(presetSaveError(new Error('disk full'))).toBe(en.common.changeNotSaved);
  });
});
