import {
  SplitError,
  money,
  negate,
  splitAmongPayers,
  sum,
  validatePayerLines,
  type PayerLine,
  type SplitErrorCode,
} from '@balance/core';
import { MemberId } from '@balance/schema';
import { amountToInputText } from './format';
import { parseAmountText } from './money-input';

export type PayerEntry = 'exact' | 'equal';

/** The "Paid by" control as text fields and choices. */
export interface PayersDraft {
  /** False: one payer, chosen in `ExpenseDraft.payerId`. True: the list of payers below. */
  several: boolean;
  /** `exact`: an amount for each payer. `equal`: the ticked members share the total equally. */
  entry: PayerEntry;
  /** Members ticked in the equal entry mode. */
  included: string[];
  /** Exact entry mode: amount text for each member. Empty means the member did not pay. */
  amounts: Record<string, string>;
}

export function newPayersDraft(): PayersDraft {
  return { several: false, entry: 'exact', included: [], amounts: {} };
}

export interface PayersContext {
  /** Signed expense amount in minor units, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  groupMemberIds: readonly string[];
}

export interface PayersBalance {
  /** `pending` when there is nothing to compare yet. */
  kind: 'balanced' | 'short' | 'over' | 'pending';
  /** Size of the difference, 0 or more, in minor units. */
  gap: number;
}

export interface PayersEvaluation {
  /** Signed payer lines from core, in member ID order. Null until they are valid. */
  lines: PayerLine[] | null;
  /** Positive minor units for each member who pays, for display. */
  amounts: Record<string, number>;
  /** Members whose amount field is not a valid number. */
  fieldErrors: Record<string, true>;
  /** First reason core gives for refusing the lines, or null. */
  error: SplitErrorCode | null;
  /** What the payers paid so far, as a positive amount. Null while a field is not valid. */
  paid: number | null;
  balance: PayersBalance;
  valid: boolean;
}

const PENDING: PayersBalance = { kind: 'pending', gap: 0 };

function signed(value: number, total: number, currency: string): number {
  return total < 0 && value !== 0 ? negate(money(value, currency)).amount : value;
}

function sumMinor(values: readonly number[], currency: string): number | null {
  try {
    return sum(
      values.map((v) => money(v, currency)),
      currency,
    ).amount;
  } catch {
    return null;
  }
}

function codeOf(error: unknown): SplitErrorCode {
  if (error instanceof SplitError) return error.code;
  throw error;
}

/** Amounts typed for each member: the valid ones above 0, and the members with a bad field. */
function parseAmounts(draft: PayersDraft, currency: string) {
  const entered: Record<string, number> = {};
  const fieldErrors: Record<string, true> = {};
  for (const [id, text] of Object.entries(draft.amounts)) {
    const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
    if (!parsed.ok) fieldErrors[id] = true;
    else if (parsed.amount > 0) entered[id] = parsed.amount;
  }
  return { entered, fieldErrors };
}

function balanceOf(total: number | null, paid: number | null): PayersBalance {
  if (total === null || paid === null) return PENDING;
  const gap = Math.abs(total) - paid;
  if (gap === 0) return { kind: 'balanced', gap: 0 };
  return { kind: gap > 0 ? 'short' : 'over', gap: Math.abs(gap) };
}

function evaluateEqual(draft: PayersDraft, ctx: PayersContext): PayersEvaluation {
  const none = { lines: null, amounts: {}, fieldErrors: {}, error: null, paid: null };
  if (ctx.total === null) return { ...none, balance: PENDING, valid: false };
  try {
    const lines = splitAmongPayers(
      ctx.total,
      draft.included.map((id) => MemberId.parse(id)),
      { memberIds: ctx.groupMemberIds },
    );
    const amounts = Object.fromEntries(lines.map((l) => [l.member_id, Math.abs(l.amount)]));
    return {
      ...none,
      lines,
      amounts,
      paid: Math.abs(ctx.total),
      balance: { kind: 'balanced', gap: 0 },
      valid: true,
    };
  } catch (e) {
    return { ...none, error: codeOf(e), balance: PENDING, valid: false };
  }
}

function evaluateExact(draft: PayersDraft, ctx: PayersContext): PayersEvaluation {
  const { entered, fieldErrors } = parseAmounts(draft, ctx.currency);
  const none = { lines: null, amounts: entered, fieldErrors, error: null, paid: null };
  if (Object.keys(fieldErrors).length > 0) return { ...none, balance: PENDING, valid: false };
  const paid = sumMinor(Object.values(entered), ctx.currency);
  if (ctx.total === null) return { ...none, paid, balance: PENDING, valid: false };
  const total = ctx.total;
  const balance = balanceOf(total, paid);
  try {
    const lines = validatePayerLines(
      total,
      Object.entries(entered).map(([id, amount]) => ({
        member_id: MemberId.parse(id),
        amount: signed(amount, total, ctx.currency),
      })),
      { memberIds: ctx.groupMemberIds },
    );
    return { ...none, lines, paid, balance, valid: true };
  } catch (e) {
    return { ...none, paid, balance, error: codeOf(e), valid: false };
  }
}

/** Check the several-payers list with core: `validatePayerLines` and `splitAmongPayers`. */
export function evaluatePayers(draft: PayersDraft, ctx: PayersContext): PayersEvaluation {
  return draft.entry === 'equal' ? evaluateEqual(draft, ctx) : evaluateExact(draft, ctx);
}

/** Turn on "Several people paid". The one payer so far keeps the whole amount. */
export function enterSeveral(payerId: string, total: number | null, currency: string): PayersDraft {
  return {
    several: true,
    entry: 'exact',
    included: payerId === '' ? [] : [payerId],
    amounts:
      payerId === '' || total === null ? {} : { [payerId]: amountToInputText(total, currency) },
  };
}

/**
 * Change the entry mode. Exact to equal keeps every payer in the list, and a member with an amount
 * who is not in it yet joins it. Equal to exact
 * fills the fields with the equal amounts, so the first view is already balanced.
 */
export function selectEntry(
  draft: PayersDraft,
  entry: PayerEntry,
  ctx: PayersContext,
): PayersDraft {
  if (entry === draft.entry) return draft;
  if (entry === 'equal') {
    const paying = Object.keys(parseAmounts(draft, ctx.currency).entered);
    const included = [...draft.included, ...paying.filter((id) => !draft.included.includes(id))];
    return { ...draft, entry, included };
  }
  const shown = evaluateEqual(draft, ctx).amounts;
  const filled = Object.keys(shown).length > 0;
  return {
    ...draft,
    entry,
    amounts: filled
      ? Object.fromEntries(
          Object.entries(shown).map(([id, amount]) => [
            id,
            amountToInputText(amount, ctx.currency),
          ]),
        )
      : draft.amounts,
  };
}

/** Tick or untick a payer in the equal entry mode. `order` keeps the list in member order. */
export function togglePayer(draft: PayersDraft, memberId: string, order: readonly string[]) {
  const has = draft.included.includes(memberId);
  const included = has
    ? draft.included.filter((id) => id !== memberId)
    : order.filter((id) => id === memberId || draft.included.includes(id));
  return { ...draft, included };
}

/**
 * "Share the rest equally": the amount still to assign is split among the members who already
 * have an amount, with core `splitAmongPayers`, and added to their amounts. Only when the payers
 * paid less than the total. Anything else returns the draft unchanged.
 */
export function shareRest(draft: PayersDraft, ctx: PayersContext): PayersDraft {
  if (draft.entry !== 'exact' || ctx.total === null) return draft;
  const { entered, fieldErrors } = parseAmounts(draft, ctx.currency);
  const ids = Object.keys(entered);
  const paid = sumMinor(Object.values(entered), ctx.currency);
  if (Object.keys(fieldErrors).length > 0 || ids.length === 0 || paid === null) return draft;
  const rest = Math.abs(ctx.total) - paid;
  if (rest <= 0) return draft;
  const parts = splitAmongPayers(
    signed(rest, ctx.total, ctx.currency),
    ids.map((id) => MemberId.parse(id)),
    { memberIds: ctx.groupMemberIds },
  );
  const amounts = { ...draft.amounts };
  for (const part of parts) {
    const now = sumMinor([entered[part.member_id] ?? 0, Math.abs(part.amount)], ctx.currency);
    amounts[part.member_id] = amountToInputText(now ?? 0, ctx.currency);
  }
  return { ...draft, amounts };
}

/** True when "Share the rest equally" has something to do. */
export function canShareRest(draft: PayersDraft, evaluation: PayersEvaluation): boolean {
  return (
    draft.entry === 'exact' &&
    evaluation.balance.kind === 'short' &&
    Object.keys(evaluation.amounts).length > 0
  );
}

/**
 * The payer to keep when the person goes back to one payer: the one with the largest amount
 * (the first in member order on a tie), or the first ticked member in the equal mode.
 */
export function leadPayer(draft: PayersDraft, currency: string): string | null {
  if (draft.entry === 'equal') return draft.included[0] ?? null;
  const { entered } = parseAmounts(draft, currency);
  let best: string | null = null;
  for (const id of Object.keys(entered).sort()) {
    const amount = entered[id] ?? 0;
    if (best === null || amount > (entered[best] ?? 0)) best = id;
  }
  return best;
}

/** Who paid: the one payer, or the list of payers while there are two or more. */
export interface PaidBy {
  payerId: string;
  payers: PayersDraft;
}

/**
 * The members who paid, in `order`: the one payer, or (two or more) the ticked members and, in
 * the exact entry mode, every member with an amount.
 */
export function payerIdsOf(value: PaidBy, order: readonly string[]): string[] {
  const { payers } = value;
  if (!payers.several) return value.payerId === '' ? [] : [value.payerId];
  return order.filter(
    (id) =>
      payers.included.includes(id) ||
      (payers.entry === 'exact' && (payers.amounts[id] ?? '').trim() !== ''),
  );
}

/**
 * Picking a person in "Paid by" adds them as a payer. From one payer this starts the list of
 * payers as before (the first payer keeps the whole amount, exact amounts), with the new person
 * added with no amount yet.
 */
export function addPayer(
  value: PaidBy,
  memberId: string,
  ctx: { total: number | null; currency: string },
  order: readonly string[],
): PaidBy {
  if (payerIdsOf(value, order).includes(memberId)) return value;
  const start = value.payers.several
    ? value.payers
    : enterSeveral(value.payerId, ctx.total, ctx.currency);
  return { ...value, payers: togglePayer(start, memberId, order) };
}

/**
 * Picking another member in a payer's own field puts them in that payer's place: the one payer,
 * or in the list of payers with the same amount. A member who already pays is not offered there.
 */
export function replacePayer(
  value: PaidBy,
  oldId: string,
  newId: string,
  order: readonly string[],
): PaidBy {
  if (oldId === newId) return value;
  if (!value.payers.several) return { ...value, payerId: newId };
  if (payerIdsOf(value, order).includes(newId)) return value;
  const { payers } = value;
  const amounts: Record<string, string> = {};
  for (const [id, text] of Object.entries(payers.amounts))
    amounts[id === oldId ? newId : id] = text;
  const swapped = payers.included.map((id) => (id === oldId ? newId : id));
  return {
    payerId: value.payerId === oldId ? newId : value.payerId,
    payers: { ...payers, included: order.filter((id) => swapped.includes(id)), amounts },
  };
}

/**
 * The x of a payer removes them. Down to one payer, the list goes away and that person is the one
 * payer again, who pays the whole amount. The only payer cannot be removed.
 */
export function removePayer(value: PaidBy, memberId: string, order: readonly string[]): PaidBy {
  const now = payerIdsOf(value, order);
  if (!value.payers.several || !now.includes(memberId) || now.length <= 1) return value;
  const rest = now.filter((id) => id !== memberId);
  if (rest.length === 1) return { payerId: rest[0] as string, payers: newPayersDraft() };
  const amounts = { ...value.payers.amounts };
  delete amounts[memberId];
  return {
    ...value,
    payers: {
      ...value.payers,
      included: value.payers.included.filter((id) => id !== memberId),
      amounts,
    },
  };
}
