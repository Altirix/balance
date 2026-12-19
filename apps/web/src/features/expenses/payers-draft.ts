import {
  money,
  negate,
  splitAmongPayers,
  validatePayerLines,
  type PayerLine,
  type SplitErrorCode,
} from '@balance/core';
import { MemberId } from '@balance/schema';
import { amountToInputText } from '../../components/money';
import { parseAmountText } from './money-input';
import type { MemberOption } from './members';
import { gapBalance, splitErrorCode, sumMinor } from './split-draft';

/**
 * The "Paid by" control. Two or more payers share the total equally; a payer whose amount was
 * typed is pinned to it and the others share what is left (core `splitAmongPayers`). Clearing a
 * typed amount unpins it.
 */
export interface PayersDraft {
  /** False: one payer, `ExpenseDraft.payerId`. True: the list below. */
  several: boolean;
  /** The payers, in member order. */
  included: string[];
  /** Typed text of each pinned payer; no or empty text is not pinned. */
  amounts: Record<string, string>;
}

export function newPayersDraft(): PayersDraft {
  return { several: false, included: [], amounts: {} };
}

interface PayersContext {
  /** Signed expense amount in minor units, or null while the amount is not valid. */
  total: number | null;
  currency: string;
  groupMemberIds: readonly string[];
}

interface PayersBalance {
  kind: 'balanced' | 'short' | 'over' | 'pending';
  gap: number;
}

export interface PayersEvaluation {
  /** Signed payer lines from core, in member ID order. Null until they are valid. */
  lines: PayerLine[] | null;
  /** Positive minor units for each member who pays, for display. */
  amounts: Record<string, number>;
  fieldErrors: Record<string, true>;
  error: SplitErrorCode | null;
  /** Paid so far, positive. Null while a field is not valid. */
  paid: number | null;
  balance: PayersBalance;
  valid: boolean;
}

const PENDING: PayersBalance = { kind: 'pending', gap: 0 };

export function pinnedOf(draft: PayersDraft): string[] {
  return draft.included.filter((id) => (draft.amounts[id] ?? '').trim() !== '');
}

/**
 * Check the payers with core. With no pinned payer the lines are `splitAmongPayers` of the total.
 * Otherwise the pinned amounts stay, the others share what is left (nothing when nothing is
 * left), and `validatePayerLines` checks the lines as exact amounts are checked.
 */
export function evaluatePayers(draft: PayersDraft, ctx: PayersContext): PayersEvaluation {
  const entered: Record<string, number> = {};
  const fieldErrors: Record<string, true> = {};
  for (const id of pinnedOf(draft)) {
    const parsed = parseAmountText(draft.amounts[id] ?? '', ctx.currency, { allowZero: true });
    if (parsed.ok) entered[id] = parsed.amount;
    else fieldErrors[id] = true;
  }
  const none = { lines: null, amounts: entered, fieldErrors, error: null, paid: null };
  const fail = (error: SplitErrorCode | null = null) => ({
    ...none,
    error,
    balance: PENDING,
    valid: false,
  });
  if (Object.keys(fieldErrors).length > 0) return fail();
  const pinnedPaid = sumMinor(Object.values(entered), ctx.currency);
  if (ctx.total === null || pinnedPaid === null) return { ...fail(), paid: pinnedPaid };
  const total = ctx.total;
  const signed = (v: number) => (total < 0 && v !== 0 ? negate(money(v, ctx.currency)).amount : v);
  const free = draft.included.filter((id) => !(id in entered)).map((id) => MemberId.parse(id));
  const context = { memberIds: ctx.groupMemberIds };
  const rest = Math.abs(total) - pinnedPaid;
  try {
    if (free.length === draft.included.length) {
      const lines = splitAmongPayers(total, free, context);
      const amounts = Object.fromEntries(lines.map((l) => [l.member_id, Math.abs(l.amount)]));
      const paid = Math.abs(total);
      return { ...none, amounts, lines, paid, balance: gapBalance(paid, paid), valid: true };
    }
    const amounts: Record<string, number> = { ...entered };
    for (const id of free) amounts[id] = 0;
    if (free.length > 0 && rest > 0) {
      for (const part of splitAmongPayers(signed(rest), free, context)) {
        amounts[part.member_id] = Math.abs(part.amount);
      }
    }
    const paid = sumMinor(Object.values(amounts), ctx.currency);
    const balance = paid === null ? PENDING : gapBalance(Math.abs(total), paid);
    const base = { ...none, amounts, paid, balance };
    try {
      const lines = validatePayerLines(
        total,
        Object.entries(amounts)
          .filter(([, amount]) => amount > 0)
          .map(([id, amount]) => ({ member_id: MemberId.parse(id), amount: signed(amount) })),
        context,
      );
      return { ...base, lines, valid: true };
    } catch (e) {
      return { ...base, error: splitErrorCode(e), valid: false };
    }
  } catch (e) {
    return fail(splitErrorCode(e));
  }
}

/** Two or more payers from one: the one payer so far and the new one share the total equally. */
export function startSeveral(payerId: string): PayersDraft {
  return { several: true, included: payerId === '' ? [] : [payerId], amounts: {} };
}

/** The one payer of a saved expense: the largest amount, the lowest member ID on a tie. */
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

/** Who paid: the one payer, or the list of payers while there are two or more. */
export interface PaidBy {
  payerId: string;
  payers: PayersDraft;
}

/**
 * Who paid, from saved lines: the lead payer, and the list when there are several. With `pin`,
 * lines that are not core's equal share of the total open pinned; equal ones always share again.
 */
export function paidByFromLines(
  lines: readonly { member_id: string; amount: number }[],
  pin?: { total: number; currency: string },
): PaidBy {
  const payerId = leadPayer(lines) ?? lines[0]?.member_id ?? '';
  if (lines.length <= 1) return { payerId, payers: newPayersDraft() };
  const pinned = pin !== undefined && !isEqualShare(lines, pin.total);
  const amounts = pinned
    ? Object.fromEntries(
        lines.map((l) => [l.member_id, amountToInputText(Math.abs(l.amount), pin.currency)]),
      )
    : {};
  return { payerId, payers: { several: true, included: lines.map((l) => l.member_id), amounts } };
}

/** The members who paid, in `order`: the one payer, or the payers in the list. */
export function payerIdsOf(value: PaidBy, order: readonly string[]): string[] {
  const { payers } = value;
  if (!payers.several) return value.payerId === '' ? [] : [value.payerId];
  const known = order.filter((id) => payers.included.includes(id));
  return [...known, ...payers.included.filter((id) => !order.includes(id))];
}

/** "Add a person" adds a payer; nobody is pinned by it, so the unpinned share again. */
export function addPayer(value: PaidBy, memberId: string, order: readonly string[]): PaidBy {
  if (payerIdsOf(value, order).includes(memberId)) return value;
  const start = value.payers.several ? value.payers : startSeveral(value.payerId);
  const included = order.filter((id) => id === memberId || start.included.includes(id));
  return { ...value, payers: { ...start, included } };
}

/** Another member picked in a payer's own field takes that payer's place and typed amount. */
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
  const swap = (id: string) => (id === oldId ? newId : id);
  const amounts = Object.fromEntries(
    Object.entries(payers.amounts).map(([id, text]) => [swap(id), text]),
  );
  const swapped = payers.included.map(swap);
  return {
    payerId: swap(value.payerId),
    payers: { ...payers, included: order.filter((id) => swapped.includes(id)), amounts },
  };
}

/**
 * The x of a payer. Down to one payer, the list goes and that person pays the whole amount. The
 * only payer cannot be removed.
 */
export function removePayer(value: PaidBy, memberId: string, order: readonly string[]): PaidBy {
  const now = payerIdsOf(value, order);
  if (!value.payers.several || !now.includes(memberId) || now.length <= 1) return value;
  const rest = now.filter((id) => id !== memberId);
  const [only] = rest;
  if (rest.length === 1 && only !== undefined) return { payerId: only, payers: newPayersDraft() };
  return {
    ...value,
    payers: {
      ...value.payers,
      included: value.payers.included.filter((id) => id !== memberId),
      amounts: setPayerAmount(value.payers, memberId, '').amounts,
    },
  };
}

/** Typed text pins the payer, empty text unpins them. */
export function setPayerAmount(draft: PayersDraft, memberId: string, text: string): PayersDraft {
  const amounts = { ...draft.amounts };
  if (text.trim() === '') delete amounts[memberId];
  else amounts[memberId] = text;
  return { ...draft, amounts };
}

/** A change asked for on the Paid by card. */
export type PayersEdit =
  | { kind: 'add'; ids: readonly string[] }
  | { kind: 'remove'; id: string }
  | { kind: 'replace'; id: string; by: string }
  | { kind: 'amount'; id: string; text: string };

function editPayers(value: PaidBy, edit: PayersEdit, order: readonly string[]): PaidBy {
  switch (edit.kind) {
    case 'add':
      return edit.ids.reduce((v, id) => addPayer(v, id, order), value);
    case 'remove':
      return removePayer(value, edit.id, order);
    case 'replace':
      return replacePayer(value, edit.id, edit.by, order);
    case 'amount':
      return { ...value, payers: setPayerAmount(value.payers, edit.id, edit.text) };
  }
}

/** The props of the Paid by card that read and change the payers: its edits come back as a value. */
export function payersCard(
  value: PaidBy,
  members: readonly MemberOption[],
  onChange: (value: PaidBy) => void,
) {
  const order = members.map((m) => m.id);
  return {
    value,
    members,
    ids: payerIdsOf(value, order),
    onEdit: (edit: PayersEdit) => onChange(editPayers(value, edit, order)),
  };
}
