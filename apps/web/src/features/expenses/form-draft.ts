/*
 * The rules of the Add and Edit expense form, without React: the form it opens with, and how
 * each change moves the draft on (a preset fills the split, a new date picks who is included,
 * a new description picks the category). ExpenseForm keeps the form in state and calls these.
 */
import type { CategoryHistory, ExpenseRecord, ProjectionState } from '@balance/core';
import { IsoDate, newId } from '@balance/schema';
import { followDescription } from '../categories/history';
import { loadLastCurrency } from '../currency/last';
import { applyPresetToExpense } from '../presets';
import { dateInZone } from '../../group/events';
import {
  draftFromExpense,
  evaluateExpense,
  newExpenseDraft,
  type ExpenseDraft,
} from './expense-draft';
import { amountToInputText } from './format';
import { selectableMembers } from './members';
import { newSplitDraft, type SplitDraft } from './split-draft';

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

/** Why a save failed: the device is full (and could not send it), or anything else. */
export type SaveFailure = 'storageFull' | 'error';

/** A photo of the saved expense whose removal waits for the form to be saved. */
export interface HeldPhoto {
  id: string;
  /** Projection version for `attachment.removed`, null while the photo's event is not queued. */
  version: number | null;
}

/** The whole state of the Add or Edit expense form. */
export interface ExpenseForm {
  draft: ExpenseDraft;
  /** The currency of this expense. The group currency is the context's. */
  currency: string;
  /** The own rate, kept as text. A saved manual rate opens in the field. */
  manual: string;
  /** True when the person opened the own-rate field. */
  manualOpen: boolean;
  /** What shows: the form, Assign items, or the New category page with the name it opened with. */
  view: { kind: 'form' } | { kind: 'items' } | { kind: 'category'; name: string };
  /** True after a save attempt: every error shows. */
  attempted: boolean;
  /** The save: running, failed and why, or neither. */
  save: 'idle' | 'saving' | SaveFailure;
  /** Photos of the saved expense removed in the form: they go when it is saved. */
  held: readonly HeldPhoto[];
  /** A new expense has its ID from the start, so photos picked in the form can name their owner. */
  photoOwnerId: string;
  /** The version the form opened with. A later change from another device makes a conflict (D07). */
  baseVersion: number;
}

/** What the form opens on: a saved expense, a scan's draft, the parked form of Add. */
export interface FormStart {
  groupId: string;
  /** The group currency. */
  baseCurrency: string;
  expense?: ExpenseRecord | undefined;
  scan?: { draft: ExpenseDraft; currency: string } | undefined;
  /** The history entry whose parked form opens again (Back from Scan). */
  parkedKey: string | null;
}

/** The form as it opens. */
export function startForm(opener: FormOpener, start: FormStart): ExpenseForm {
  const { expense, scan, baseCurrency } = start;
  const parked = expense === undefined ? takeParked(start.parkedKey, start.groupId) : null;
  return {
    draft: startDraft(opener, parked, expense, scan?.draft),
    currency:
      expense?.data.currency ??
      scan?.currency ??
      parked?.currency ??
      loadLastCurrency(start.groupId) ??
      baseCurrency,
    manual: parked?.manual ?? savedManualRate(expense, baseCurrency),
    manualOpen: false,
    view: { kind: 'form' },
    attempted: false,
    save: 'idle',
    held: [],
    photoOwnerId: expense?.id ?? parked?.photoOwnerId ?? newId(),
    baseVersion: expense?.version ?? 0,
  };
}

/** The own rate of a saved expense opens in the field. */
function savedManualRate(expense: ExpenseRecord | undefined, baseCurrency: string): string {
  if (expense?.data.rate_source !== 'manual') return '';
  return expense.data.currency !== baseCurrency ? expense.data.rate : '';
}

/** Another currency. An own rate belongs to one pair of currencies, so it goes. */
export function changeFormCurrency(
  form: ExpenseForm,
  currency: string,
  rules: DraftRules,
): ExpenseForm {
  if (currency === form.currency) return form;
  return {
    ...form,
    currency,
    manual: '',
    manualOpen: false,
    draft: reapplyPreset(form.draft, { ...rules, currency }),
  };
}

/**
 * The draft with a new item split. `receipt` is the items' total when the amount follows the
 * items: it becomes the amount, as Done on Assign items does.
 */
export function withItems(
  draft: ExpenseDraft,
  split: SplitDraft,
  receipt: number | null,
  rules: DraftRules,
): ExpenseDraft {
  const next = changeDraftSplit(draft, split);
  if (receipt === null || receipt <= 0) return next;
  return patchDraft(next, { amount: amountToInputText(receipt, rules.currency) }, rules);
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

/** Keeps the form as typed while the member scans, to come back to. */
export function parkForm(key: string, groupId: string, form: ExpenseForm): void {
  parkAdd({
    key,
    groupId,
    draft: form.draft,
    currency: form.currency,
    manual: form.manual,
    photoOwnerId: form.photoOwnerId,
  });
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
  if (parked === null || parked.merged === true) return scanDraft;
  parkedAdd = { ...parked, merged: true };
  return withScan(parked.draft, scanDraft);
}

/**
 * The form opened over a scan. A form that was being typed when Scan was opened keeps its
 * payers and a typed description; the amount, date and items come from the receipt, and the
 * split opens on Items.
 */
function withScan(typed: ExpenseDraft, scan: ExpenseDraft): ExpenseDraft {
  return {
    ...typed,
    amount: scan.amount === '' ? typed.amount : scan.amount,
    title: typed.title.trim() === '' ? scan.title : typed.title,
    date: scan.date,
    ...(typed.categoryTouched ? {} : { categoryId: scan.categoryId }),
    split: scan.split,
    splitTouched: true,
    presetId: null,
  };
}

/** The saved expense, or a new one paid by the member. Its split starts with nobody: who shares an expense is picked, not assumed. */
function initialDraft(opener: FormOpener, expense?: ExpenseRecord): ExpenseDraft {
  if (expense) return draftFromExpense(expense.data, expense.data.currency);
  const date = dateInZone(opener.timeZone);
  const selectable = selectableMembers(opener.state);
  const payerId = selectable.some((m) => m.id === opener.memberId)
    ? opener.memberId
    : (selectable[0]?.id ?? '');
  return newExpenseDraft({ date, payerId, participantIds: [] });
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

/** A new date. A preset fills the split again; the people picked stay. */
export function changeDraftDate(
  draft: ExpenseDraft,
  date: string,
  rules: DraftRules,
): ExpenseDraft {
  return patchDraft(draft, { date }, rules);
}

/** A preset chosen, or none: then the split starts again with nobody in it. */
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
      split: newSplitDraft([]),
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
