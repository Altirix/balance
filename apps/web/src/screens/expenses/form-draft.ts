/*
 * The rules of the Add and Edit expense form, without React: the draft it opens with, and how
 * each change moves the draft on (a preset fills the split, a new date picks who is included,
 * a new description picks the category). ExpenseForm keeps the draft in state and calls these.
 */
import type { CategoryHistory, ExpenseRecord, ProjectionState } from '@balance/core';
import { IsoDate } from '@balance/schema';
import { followDescription } from '../../features/categories/history';
import {
  draftFromExpense,
  evaluateExpense,
  newExpenseDraft,
  type ExpenseDraft,
} from '../../features/expenses/expense-draft';
import { defaultParticipantIds, selectableMembers } from '../../features/expenses/members';
import { newSplitDraft, type SplitDraft } from '../../features/expenses/split-draft';
import { applyPresetToExpense } from '../../features/presets';
import { dateInZone } from '../../group/events';
import { withScan } from './scan-step';

/** What the form needs to know about the group to move its draft on. */
export interface DraftRules {
  readonly state: ProjectionState;
  /** The currency of this expense (a preset's amounts depend on it). */
  readonly currency: string;
  readonly categoryHistory: CategoryHistory;
}

/** Who opens the form, in which group. */
export interface FormOpener {
  readonly state: ProjectionState;
  readonly timeZone: string;
  readonly memberId: string;
}

/**
 * What was typed in Add expense when the member opened Scan receipt. Back from Scan pops to the
 * same history entry (same location key), and the form opens with it again. A new visit to Add
 * (another key) starts empty. Kept in memory only: a reload starts the form again.
 */
export interface ParkedAdd {
  key: string;
  groupId: string;
  draft: ExpenseDraft;
  currency: string;
  manual: string;
  photoOwnerId: string;
  /** Merged into a scan's form once: later visits of that form keep its own edits. */
  merged?: boolean;
}

let parkedAdd: ParkedAdd | null = null;

/** Keeps the form as typed while the member scans (one at a time). */
export function parkAdd(parked: ParkedAdd): void {
  parkedAdd = parked;
}

/** Forgets the parked form: the expense was saved. */
export function clearParkedAdd(): void {
  parkedAdd = null;
}

/** The parked form of this history entry and group, if any. */
export function takeParked(key: string | null, groupId: string): ParkedAdd | null {
  const parked = parkedAdd;
  if (parked === null || parked.key !== key || parked.groupId !== groupId) return null;
  return parked;
}

/**
 * The first draft of the form: the saved expense, the parked form, a scan, or a new one. A
 * parked form merges into a scan's draft once; the parked form is marked so later visits of the
 * scan's form keep their own edits.
 */
export function startDraft(
  opener: FormOpener,
  parked: ParkedAdd | null,
  expense?: ExpenseRecord,
  scanDraft?: ExpenseDraft,
): ExpenseDraft {
  if (scanDraft === undefined) return parked?.draft ?? initialDraft(opener, expense);
  if (parked === null || parked.merged === true) return withPeople(opener.state, scanDraft);
  parkedAdd = { ...parked, merged: true };
  return withPeople(opener.state, withScan(parked.draft, scanDraft));
}

/**
 * A scan names no one in the split: the Equal, Shares and Exact tabs start with the members
 * active on its date, as a new form does. Who had which item is still chosen in Items.
 */
function withPeople(state: ProjectionState, draft: ExpenseDraft): ExpenseDraft {
  if (draft.split.included.length > 0) return draft;
  const included = defaultParticipantIds(state, draft.date);
  return { ...draft, split: { ...draft.split, included } };
}

/** The saved expense, or a new one paid by the member, split among those active today. */
function initialDraft(opener: FormOpener, expense?: ExpenseRecord): ExpenseDraft {
  if (expense) return draftFromExpense(expense.data, expense.data.currency);
  const date = dateInZone(opener.timeZone);
  const selectable = selectableMembers(opener.state);
  const payerId = selectable.some((m) => m.id === opener.memberId)
    ? opener.memberId
    : (selectable[0]?.id ?? '');
  return newExpenseDraft({
    date,
    payerId,
    participantIds: defaultParticipantIds(opener.state, date),
  });
}

/** Fields that change what a preset fills in: the preset, the amount, the sign, the date. */
const PRESET_INPUTS = ['presetId', 'amount', 'refund', 'date'] as const;

/** While a preset is chosen and the split is not changed by hand, the preset fills the split. */
export function reapplyPreset(draft: ExpenseDraft, rules: DraftRules): ExpenseDraft {
  if (draft.presetId === null || draft.presetEdited) return draft;
  const preset = rules.state.presets[draft.presetId];
  if (preset === undefined || preset.deleted || !IsoDate.safeParse(draft.date).success) {
    return draft;
  }
  const groupMemberIds = Object.keys(rules.state.members);
  const { total } = evaluateExpense(draft, { currency: rules.currency, groupMemberIds });
  const applied = applyPresetToExpense(preset, {
    state: rules.state,
    date: draft.date,
    total,
    currency: rules.currency,
  });
  return applied.ok ? { ...draft, split: applied.split, splitTouched: true } : draft;
}

/**
 * The draft with some fields changed. A new description picks the category until one is
 * chosen by hand (D41); a change to a preset input fills the split from the preset again.
 */
export function patchDraft(
  draft: ExpenseDraft,
  change: Partial<ExpenseDraft>,
  rules: DraftRules,
): ExpenseDraft {
  let next = { ...draft, ...change };
  if ('title' in change) next = followDescription(next, rules.categoryHistory);
  return PRESET_INPUTS.some((key) => key in change) ? reapplyPreset(next, rules) : next;
}

/**
 * A new date. A preset fills the split again; a split changed by hand stays; otherwise the split
 * includes the members active on the new date.
 */
export function changeDraftDate(
  draft: ExpenseDraft,
  date: string,
  rules: DraftRules,
): ExpenseDraft {
  if (draft.splitTouched || draft.presetId !== null) return patchDraft(draft, { date }, rules);
  const included = defaultParticipantIds(rules.state, date);
  return patchDraft(draft, { date, split: { ...draft.split, included } }, rules);
}

/** A preset chosen, or none: then the default split among the members active on the date. */
export function chooseDraftPreset(
  draft: ExpenseDraft,
  presetId: string | null,
  rules: DraftRules,
): ExpenseDraft {
  if (presetId !== null) return patchDraft(draft, { presetId, presetEdited: false }, rules);
  return patchDraft(
    draft,
    {
      presetId: null,
      presetEdited: false,
      splitTouched: false,
      split: newSplitDraft(defaultParticipantIds(rules.state, draft.date)),
    },
    rules,
  );
}

/** A change in the split card or in Assign items. A different split no longer follows a preset. */
export function changeDraftSplit(draft: ExpenseDraft, split: SplitDraft): ExpenseDraft {
  return {
    ...draft,
    split,
    splitTouched: true,
    presetEdited: draft.presetEdited || JSON.stringify(split) !== JSON.stringify(draft.split),
  };
}
