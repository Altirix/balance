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

/**
 * The "Paid by" control. With two or more payers the total is shared equally between them, and a
 * payer whose amount was typed is pinned to it: the payers who are not pinned share what is left
 * equally (core `splitAmongPayers`). Clearing a typed amount unpins it.
 */
export interface PayersDraft {
  /** False: one payer, chosen in `ExpenseDraft.payerId`. True: the list of payers below. */
  several: boolean;
  /** The payers, in member order. */
  included: string[];
  /** Typed amount text of each pinned payer. A payer with no text here (or empty text) is not pinned. */
  amounts: Record<string, string>;
}

export function newPayersDraft(): PayersDraft {
  return { several: false, included: [], amounts: {} };
}

export interface PayersContext {
  /** Signed expense amount in minor units, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  groupMemberIds: readonly string[];
}

interface PayersBalance {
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

/** The payers whose amount was typed: their text is not empty. */
export function pinnedOf(draft: PayersDraft): string[] {
  return draft.included.filter((id) => (draft.amounts[id] ?? '').trim() !== '');
}

/** Typed amounts of the pinned payers (0 or more), and the pinned payers with a bad field. */
function parseAmounts(draft: PayersDraft, currency: string) {
  const entered: Record<string, number> = {};
  const fieldErrors: Record<string, true> = {};
  for (const id of pinnedOf(draft)) {
    const parsed = parseAmountText(draft.amounts[id] ?? '', currency, { allowZero: true });
    if (!parsed.ok) fieldErrors[id] = true;
    else entered[id] = parsed.amount;
  }
  return { entered, fieldErrors };
}

function balanceOf(total: number | null, paid: number | null): PayersBalance {
  if (total === null || paid === null) return PENDING;
  const gap = Math.abs(total) - paid;
  if (gap === 0) return { kind: 'balanced', gap: 0 };
  return { kind: gap > 0 ? 'short' : 'over', gap: Math.abs(gap) };
}

/**
 * Check the payers with core. With no pinned payer the lines are core `splitAmongPayers` of the
 * total, as "paid equally" always was. Otherwise the pinned amounts stay, the others share what is
 * left with `splitAmongPayers` (nothing when nothing is left), and `validatePayerLines` checks the
 * lines as exact amounts are checked.
 */
export function evaluatePayers(draft: PayersDraft, ctx: PayersContext): PayersEvaluation {
  const { entered, fieldErrors } = parseAmounts(draft, ctx.currency);
  const none = { lines: null, amounts: entered, fieldErrors, error: null, paid: null };
  if (Object.keys(fieldErrors).length > 0) return { ...none, balance: PENDING, valid: false };
  const pinnedPaid = sumMinor(Object.values(entered), ctx.currency);
  if (ctx.total === null || pinnedPaid === null) {
    return { ...none, paid: pinnedPaid, balance: PENDING, valid: false };
  }
  const total = ctx.total;
  const free = draft.included.filter((id) => !(id in entered));
  const rest = Math.abs(total) - pinnedPaid;
  try {
    if (free.length === draft.included.length) {
      const lines = splitAmongPayers(
        total,
        free.map((id) => MemberId.parse(id)),
        { memberIds: ctx.groupMemberIds },
      );
      const amounts = Object.fromEntries(lines.map((l) => [l.member_id, Math.abs(l.amount)]));
      const paid = Math.abs(total);
      return { ...none, amounts, lines, paid, balance: balanceOf(total, paid), valid: true };
    }
    const amounts: Record<string, number> = { ...entered };
    for (const id of free) amounts[id] = 0;
    if (free.length > 0 && rest > 0) {
      const parts = splitAmongPayers(
        signed(rest, total, ctx.currency),
        free.map((id) => MemberId.parse(id)),
        { memberIds: ctx.groupMemberIds },
      );
      for (const part of parts) amounts[part.member_id] = Math.abs(part.amount);
    }
    const paid = sumMinor(Object.values(amounts), ctx.currency);
    const balance = balanceOf(total, paid);
    const base = { ...none, amounts, paid, balance };
    try {
      const lines = validatePayerLines(
        total,
        Object.entries(amounts)
          .filter(([, amount]) => amount > 0)
          .map(([id, amount]) => ({
            member_id: MemberId.parse(id),
            amount: signed(amount, total, ctx.currency),
          })),
        { memberIds: ctx.groupMemberIds },
      );
      return { ...base, lines, valid: true };
    } catch (e) {
      return { ...base, error: codeOf(e), valid: false };
    }
  } catch (e) {
    return { ...none, error: codeOf(e), balance: PENDING, valid: false };
  }
}

/** Two or more payers from one: the one payer so far and the new one share the total equally. */
export function startSeveral(payerId: string): PayersDraft {
  return { several: true, included: payerId === '' ? [] : [payerId], amounts: {} };
}

/**
 * The payer to keep as the one payer of a saved expense: the one with the largest amount, the
 * lowest member ID on a tie.
 */
export function leadPayer(lines: readonly { member_id: string; amount: number }[]): string | null {
  let best: { member_id: string; amount: number } | null = null;
  for (const line of [...lines].sort((a, b) => (a.member_id < b.member_id ? -1 : 1))) {
    if (best === null || Math.abs(line.amount) > Math.abs(best.amount)) best = line;
  }
  return best?.member_id ?? null;
}

/** True when the lines are exactly core's equal share of the total between their members. */
function isEqualShare(lines: readonly { member_id: string; amount: number }[], total: number) {
  const ids = lines.map((l) => l.member_id);
  try {
    const shares = splitAmongPayers(
      total,
      ids.map((id) => MemberId.parse(id)),
      { memberIds: ids },
    );
    return shares.every(
      (share) => lines.find((l) => l.member_id === share.member_id)?.amount === share.amount,
    );
  } catch {
    return false;
  }
}

/**
 * The payers of a saved expense. Lines that are core's equal share of the total open unpinned,
 * so they share again when the total or the payers change; any other lines open all pinned.
 */
export function payersFromLines(
  lines: readonly { member_id: string; amount: number }[],
  total: number,
  currency: string,
): PayersDraft {
  const ids = lines.map((l) => l.member_id);
  const equal = isEqualShare(lines, total);
  return {
    several: true,
    included: ids,
    amounts: equal
      ? {}
      : Object.fromEntries(
          lines.map((l) => [l.member_id, amountToInputText(Math.abs(l.amount), currency)]),
        ),
  };
}

/** Who paid: the one payer, or the list of payers while there are two or more. */
export interface PaidBy {
  payerId: string;
  payers: PayersDraft;
}

/** The members who paid, in `order`: the one payer, or the payers in the list. */
export function payerIdsOf(value: PaidBy, order: readonly string[]): string[] {
  const { payers } = value;
  if (!payers.several) return value.payerId === '' ? [] : [value.payerId];
  const known = order.filter((id) => payers.included.includes(id));
  return [...known, ...payers.included.filter((id) => !order.includes(id))];
}

/**
 * Picking a person in the empty "Add a person" field adds them as a payer. Nobody is pinned by
 * this: the payers who are not pinned share again, with the new one.
 */
export function addPayer(value: PaidBy, memberId: string, order: readonly string[]): PaidBy {
  if (payerIdsOf(value, order).includes(memberId)) return value;
  const start = value.payers.several ? value.payers : startSeveral(value.payerId);
  const included = order.filter((id) => id === memberId || start.included.includes(id));
  return { ...value, payers: { ...start, included } };
}

/**
 * Picking another member in a payer's own field puts them in that payer's place: the one payer,
 * or in the list of payers with the same typed amount, if any. A member who already pays is not
 * offered there.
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

/** A payer's amount field: typed text pins the payer, empty text unpins them. */
export function setPayerAmount(draft: PayersDraft, memberId: string, text: string): PayersDraft {
  const amounts = { ...draft.amounts };
  if (text.trim() === '') delete amounts[memberId];
  else amounts[memberId] = text;
  return { ...draft, amounts };
}

/**
 * The text of a payer's amount: as typed while the field is being typed in, else the pinned
 * amount, else the share core worked out.
 */
export function payerAmountText(
  editing: { id: string; text: string } | null,
  id: string,
  draft: PayersDraft,
  shown: number | undefined,
  currency: string,
): string {
  if (editing?.id === id) return editing.text;
  if (id in draft.amounts) return draft.amounts[id] ?? '';
  return shown === undefined ? '' : amountToInputText(shown, currency);
}
