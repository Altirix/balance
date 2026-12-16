import { categoryHistory } from '@balance/core';
import { afterEach, describe, expect, it } from 'vitest';
import { newExpenseDraft, type ExpenseDraft } from '../src/features/expenses/expense-draft';
import { createPreset } from '../src/features/presets';
import { loadState } from '../src/group/local';
import {
  changeDraftDate,
  changeDraftSplit,
  chooseDraftPreset,
  clearParkedAdd,
  parkAdd,
  patchDraft,
  startDraft,
  takeParked,
  type DraftRules,
} from '../src/screens/expenses/form-draft';
import { seedBalancesGroup } from './balances-seed';
import { resetAll } from './helpers';

afterEach(async () => {
  clearParkedAdd();
  await resetAll();
});

/** Ana, Ben and Chloe, members from 2025-09-01; Ana is this device. */
async function flat() {
  const g = await seedBalancesGroup({
    names: ['Ana', 'Ben', 'Chloe'],
    expenses: [
      {
        title: 'Groceries',
        date: '2025-11-20',
        payers: { Ana: 3000 },
        shares: { Ana: 1000, Ben: 1000, Chloe: 1000 },
      },
    ],
  });
  const state = await loadState(g.groupId);
  const id = (name: string) => g.ids[name] as string;
  const rules: DraftRules = {
    state,
    currency: 'GBP',
    categoryHistory: categoryHistory(state),
  };
  return { ...g, state, id, rules };
}

function draftOn(date: string, payerId: string, participantIds: string[]): ExpenseDraft {
  return { ...newExpenseDraft({ date, payerId, participantIds }), title: 'Taxi' };
}

describe('the first draft', () => {
  it('a new expense is paid by this member and split among those active today', async () => {
    const { state, id } = await flat();
    const draft = startDraft({ state, timeZone: 'Europe/London', memberId: id('Ben') }, null);
    expect(draft.payerId).toBe(id('Ben'));
    expect(draft.split.included.sort()).toEqual([id('Ana'), id('Ben'), id('Chloe')].sort());
    expect(draft.splitTouched).toBe(false);
  });

  it('the form parked for a scan opens again on the same history entry only', async () => {
    const { state, id, groupId } = await flat();
    const typed = draftOn('2025-10-01', id('Ana'), [id('Ana')]);
    parkAdd({ key: 'k1', groupId, draft: typed, currency: 'EUR', manual: '', photoOwnerId: 'p' });
    expect(takeParked('k2', groupId)).toBeNull();
    expect(takeParked('k1', 'another group')).toBeNull();
    const parked = takeParked('k1', groupId);
    const opener = { state, timeZone: 'Europe/London', memberId: id('Ana') };
    expect(startDraft(opener, parked)).toBe(typed);

    // A scan's form takes the typed title once and names everyone active on its date.
    const scanned = { ...draftOn('2025-10-02', id('Ana'), []), title: '', amount: '12.00' };
    const merged = startDraft(opener, parked, undefined, scanned);
    expect(merged).toMatchObject({ title: 'Taxi', amount: '12.00', date: '2025-10-02' });
    expect(merged.split.included).toHaveLength(3);
    const again = startDraft(opener, takeParked('k1', groupId), undefined, scanned);
    expect(again.title).toBe('');

    clearParkedAdd();
    expect(takeParked('k1', groupId)).toBeNull();
  });
});

describe('changes to the draft', () => {
  it('a new description picks the category until one is chosen by hand', async () => {
    const { id, rules } = await flat();
    // A category the app picked earlier, for a description it knows nothing about now.
    const picked = { ...draftOn('2025-10-01', id('Ana'), [id('Ana')]), categoryId: 'picked' };
    const start = draftOn('2025-10-01', id('Ana'), [id('Ana')]).categoryId;
    expect(patchDraft(picked, { title: 'Zzz unknown' }, rules).categoryId).toBe(start);
    const byHand = { ...picked, categoryTouched: true };
    expect(patchDraft(byHand, { title: 'Zzz unknown' }, rules).categoryId).toBe('picked');
    // Other fields never move the category.
    expect(patchDraft(picked, { amount: '5.00' }, rules).categoryId).toBe('picked');
  });

  it('a new date includes those active then, unless the split was changed by hand', async () => {
    const { id, rules } = await flat();
    const draft = draftOn('2025-10-01', id('Ana'), [id('Ana')]);
    expect(changeDraftDate(draft, '2025-08-01', rules).split.included).toEqual([]);
    expect(changeDraftDate(draft, '2025-10-05', rules).split.included).toHaveLength(3);
    const touched = { ...draft, splitTouched: true };
    expect(changeDraftDate(touched, '2025-10-05', rules).split.included).toEqual([id('Ana')]);
  });

  it('a preset fills the split, follows the amount, and stops once the split is changed', async () => {
    const g = await flat();
    const presetId = await createPreset(
      { groupId: g.groupId, memberId: g.id('Ana') },
      {
        name: 'Two to one',
        split: {
          method: 'weight',
          inputs: {
            participants: [
              { member_id: g.id('Ana') as never, thousandths: 2000 },
              { member_id: g.id('Chloe') as never, thousandths: 1000 },
            ],
          },
        },
      },
    );
    const state = await loadState(g.groupId);
    const rules = { ...g.rules, state };
    const draft = { ...draftOn('2025-10-01', g.id('Ana'), [g.id('Ana')]), amount: '30.00' };

    const chosen = chooseDraftPreset(draft, presetId, rules);
    expect(chosen).toMatchObject({ presetId, presetEdited: false, splitTouched: true });
    expect(chosen.split.included.sort()).toEqual([g.id('Ana'), g.id('Chloe')].sort());

    // The same split again is not a change by hand; a different one is.
    expect(changeDraftSplit(chosen, { ...chosen.split }).presetEdited).toBe(false);
    const edited = changeDraftSplit(chosen, { ...chosen.split, included: [g.id('Ben')] });
    expect(edited.presetEdited).toBe(true);
    expect(patchDraft(edited, { amount: '60.00' }, rules).split.included).toEqual([g.id('Ben')]);

    // No preset: back to the default split among those active on the date.
    const none = chooseDraftPreset(edited, null, rules);
    expect(none).toMatchObject({ presetId: null, presetEdited: false, splitTouched: false });
    expect(none.split.included).toHaveLength(3);
  });
});
