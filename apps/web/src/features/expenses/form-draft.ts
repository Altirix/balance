/*
 * The Add and Edit expense form without React: the form it opens with, how each change moves the
 * draft on (a preset fills the split, a new description picks the category), and its save.
 */
import type { CategoryHistory, ExpenseRecord, ProjectionState } from '@balance/core';
import { IsoDate, newId, type ExpenseCreatedPayload } from '@balance/schema';
import { getDb, StorageFullError } from '../../db/store';
import { dateInZone } from '../../group/events';
import { discardDrafts, releaseDrafts, removePhoto } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';
import { followDescription } from '../categories/history';
import { loadLastCurrency, saveLastCurrency } from '../currency/last';
import { applyPresetToExpense } from '../presets';
import type { KeptPictures } from '../scan/save';
import { addExpense, updateExpense } from './actions';
import {
  buildExpensePayload,
  draftFromExpense,
  evaluateExpense,
  newExpenseDraft,
  type ExpenseContext,
  type ExpenseDraft,
} from './expense-draft';
import { amountToInputText } from '../../components/money';
import { selectableMembers } from './members';
import type { ReadyRate } from './rate-draft';
import { newSplitDraft, type SplitDraft } from './split-draft';

export interface DraftRules {
  readonly state: ProjectionState;
  /** The currency of this expense (a preset's amounts depend on it). */
  readonly currency: string;
  readonly categoryHistory: CategoryHistory;
}

/** Why a save failed: the device is full (and could not send it), or anything else. */
export type SaveFailure = 'storageFull' | 'error';

/** A photo of the saved expense whose removal waits for the form to be saved. */
interface HeldPhoto {
  id: string;
  /** Projection version for `attachment.removed`, null while the photo's event is not queued. */
  version: number | null;
}

export interface ExpenseForm {
  draft: ExpenseDraft;
  currency: string;
  /** The own rate as text; a saved manual rate opens in the field. */
  manual: string;
  manualOpen: boolean;
  view: { kind: 'form' } | { kind: 'items' } | { kind: 'category'; name: string };
  /** After a save attempt every error shows. */
  attempted: boolean;
  save: 'idle' | 'saving' | SaveFailure;
  /** Photos of the saved expense removed in the form: they go when it is saved. */
  held: readonly HeldPhoto[];
  /** A new expense has its ID from the start, so photos picked in the form can name their owner. */
  photoOwnerId: string;
  /** A later change from another device makes a conflict (D07). */
  baseVersion: number;
}

/** The form as it opens: on a saved expense, a scan's draft, or the parked form of Add. */
export function startForm(
  opener: { state: ProjectionState; timeZone: string; memberId: string },
  start: {
    groupId: string;
    baseCurrency: string;
    expense?: ExpenseRecord | undefined;
    scan?: { draft: ExpenseDraft; currency: string } | undefined;
    /** The history entry whose parked form opens again (Back from Scan). */
    parkedKey: string | null;
  },
): ExpenseForm {
  const { expense, scan, baseCurrency } = start;
  const parked = expense === undefined ? takeParked(start.parkedKey, start.groupId) : null;
  const ownRate =
    expense?.data.rate_source === 'manual' && expense.data.currency !== baseCurrency
      ? expense.data.rate
      : '';
  return {
    draft: startDraft(opener, parked, expense, scan?.draft),
    currency:
      expense?.data.currency ??
      scan?.currency ??
      parked?.currency ??
      loadLastCurrency(start.groupId) ??
      baseCurrency,
    manual: parked?.manual ?? ownRate,
    manualOpen: false,
    view: { kind: 'form' },
    attempted: false,
    save: 'idle',
    held: [],
    photoOwnerId: expense?.id ?? parked?.photoOwnerId ?? newId(),
    baseVersion: expense?.version ?? 0,
  };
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

/** A new item split; `receipt`, the items' total, becomes the amount as Done does. */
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

/** Done on Assign items: back to the form, the items' total as the amount when it follows them. */
export function itemsDone(
  form: ExpenseForm,
  receipt: number | null,
  rules: DraftRules,
): ExpenseForm {
  const draft =
    receipt !== null && receipt > 0
      ? patchDraft(form.draft, { amount: amountToInputText(receipt, form.currency) }, rules)
      : form.draft;
  return { ...form, view: { kind: 'form' }, draft };
}

/**
 * What was typed in Add when Scan receipt opened. Back from Scan pops to the same history entry,
 * whose form opens with it again; another visit starts empty. In memory only.
 */
export interface ParkedAdd {
  key: string;
  groupId: string;
  draft: ExpenseDraft;
  currency: string;
  manual: string;
  photoOwnerId: string;
  /** Merged into a scan's form once: later visits keep that form's own edits. */
  merged?: boolean;
}

let parkedAdd: ParkedAdd | null = null;

export function parkAdd(parked: ParkedAdd): void {
  parkedAdd = parked;
}

export function parkForm(key: string, groupId: string, form: ExpenseForm): void {
  const { draft, currency, manual, photoOwnerId } = form;
  parkAdd({ key, groupId, draft, currency, manual, photoOwnerId });
}

export function clearParkedAdd(): void {
  parkedAdd = null;
}

export function takeParked(key: string | null, groupId: string): ParkedAdd | null {
  const parked = parkedAdd;
  if (parked === null || parked.key !== key || parked.groupId !== groupId) return null;
  return parked;
}

/**
 * The first draft: the saved expense, the parked form, a scan, or a new one. A parked form merges
 * into a scan's draft once, keeping its payers and a typed description; the amount, date and
 * items come from the receipt, and the split opens on Items.
 */
export function startDraft(
  opener: { state: ProjectionState; timeZone: string; memberId: string },
  parked: ParkedAdd | null,
  expense?: ExpenseRecord,
  scan?: ExpenseDraft,
): ExpenseDraft {
  if (scan === undefined) {
    if (parked !== null) return parked.draft;
    if (expense) return draftFromExpense(expense.data, expense.data.currency);
    // Who shares an expense is picked, not assumed: the split starts with nobody.
    const selectable = selectableMembers(opener.state);
    const payerId = selectable.some((m) => m.id === opener.memberId)
      ? opener.memberId
      : (selectable[0]?.id ?? '');
    return newExpenseDraft({ date: dateInZone(opener.timeZone), payerId, participantIds: [] });
  }
  if (parked === null || parked.merged === true) return scan;
  parkedAdd = { ...parked, merged: true };
  const typed = parked.draft;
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

/** Fields that change what a preset fills in. */
const PRESET_INPUTS = ['presetId', 'amount', 'refund', 'date'] as const;

/** While a preset is chosen and the split is not changed by hand, the preset fills the split. */
function reapplyPreset(draft: ExpenseDraft, rules: DraftRules): ExpenseDraft {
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
 * Some fields changed. A new description picks the category until one is chosen by hand (D41);
 * a change to a preset input fills the split from the preset again.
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
  const none = { splitTouched: false, split: newSplitDraft([]) };
  return patchDraft(
    draft,
    { presetId, presetEdited: false, ...(presetId === null ? none : {}) },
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

/**
 * Saves a valid form with its photos and says where to go next: the expense's detail after an
 * edit, the list after an add. A scan's form keeps its pictures, named in the payload.
 */
export async function saveExpenseForm(
  group: { groupId: string; memberId: string; currency: string },
  form: ExpenseForm,
  opened: {
    expense: ExpenseRecord | undefined;
    keep: ((payload: ExpenseCreatedPayload) => Promise<KeptPictures>) | undefined;
    evalCtx: ExpenseContext;
    rate: ReadyRate | null;
  },
): Promise<string> {
  const { expense, rate } = opened;
  const who = { groupId: group.groupId, memberId: group.memberId };
  const baseCurrency = group.currency;
  const foreign = form.currency !== baseCurrency && rate !== null;
  const payload = buildExpensePayload(
    form.draft,
    { ...opened.evalCtx, ...(foreign ? { foreign: { baseCurrency, rate } } : {}) },
    expense?.data,
  );
  const { photoOwnerId } = form;
  if (expense) {
    await updateExpense(who, expense.id, form.baseVersion, payload);
    // The photo changes land with the edit: removals, then the new photos upload.
    for (const photo of form.held) {
      await removePhoto(who, photo.id, photo.version === null ? null : { version: photo.version });
    }
  } else {
    const kept = opened.keep === undefined ? null : await opened.keep(payload);
    await addExpense(who, kept?.payload ?? payload, getDb(), photoOwnerId);
    await kept?.store({ ...who, expenseId: photoOwnerId });
    clearParkedAdd();
  }
  // The expense is queued: its photos may upload now. The expense never waits for them.
  await releaseDrafts(getDb(), photoOwnerId);
  kickUploads(who.groupId);
  saveLastCurrency(who.groupId, form.currency);
  return expense ? `/expenses/${expense.id}` : '/expenses';
}

export function saveFailureOf(error: unknown): SaveFailure {
  return error instanceof StorageFullError ? 'storageFull' : 'error';
}

/** Photos picked in the form wait as drafts until Save; leaving the form drops them. */
export function discardFormPhotos(photoOwnerId: string): void {
  discardDrafts(getDb(), photoOwnerId).catch(() => undefined);
}
