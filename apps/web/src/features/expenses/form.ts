import {
  type CategoryHistory,
  chooseRate,
  convertExpenseLines,
  type ExpenseRecord,
  FxError,
  type InvariantViolation,
  lockRate,
  money,
  MoneyError,
  nearestCachedRate,
  negate,
  type PayerLine,
  planRefund,
  type ProjectionState,
  rateIsFinal,
  type RateTable,
  receiptFees,
  type RefundRequest,
  splitAmongPayers,
  type SplitErrorCode,
  validateExpenseInvariants,
  validatePayerLines,
} from '@balance/core';
import {
  categoryById,
  ExpenseCreatedPayload,
  IsoDate,
  type Item,
  ItemId,
  MAX_NOTE_LENGTH,
  MAX_TITLE_LENGTH,
  MemberId,
  newId,
  type RateSource,
} from '@balance/schema';
import { type BalanceDb, getDb, StorageFullError } from '../../db/store';
import { loadRateTable } from '../../fx/cache';
import { amountToInputText, formatAmount } from '../../components/money';
import {
  type AmountError,
  defaultServiceSplit,
  draftFromSplit,
  evaluateSplit,
  extraAmount,
  feeAmounts,
  feeDraft,
  gapBalance,
  type ItemsDraft,
  linePrice,
  newSplitDraft,
  optionalMinor,
  parseAmountText,
  type SplitDraft,
  splitErrorCode,
  type SplitEvaluation,
  sumMinor,
} from './split';
import {
  addExpense,
  memberName,
  type MemberOption,
  selectableMembers,
  updateExpense,
} from './data';
import { nameProblem } from '../../group/name-check';
import { t } from '../../i18n';
import { dateInZone } from '../../group/events';
import { discardDrafts, releaseDrafts, removePhoto } from '../attachments/photos';
import { kickUploads } from '../attachments/queue';
import { followDescription } from '../categories/history';
import { loadLastCurrency, saveLastCurrency } from '../currency/last';
import { applyPresetToExpense } from '../presets';
import type { KeptPictures } from '../scan/save';

/** A rate the form can save: canonical text, source, and published date (null for manual). */
export interface ReadyRate {
  status: 'ready';
  rate: string;
  source: RateSource;
  rateDate: string | null;
}

/**
 * The rate of a foreign expense or settlement (D11, D12, D13): one to save (`provisional` is the
 * last cached rate), none in the cache for the pair so the form asks for one, or a typed rate
 * core refuses.
 */
export type RateChoice =
  ReadyRate | { status: 'needs-manual' } | { status: 'manual-invalid'; code: string };

export interface DraftRateInput {
  table: RateTable;
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
  currency: string;
  baseCurrency: string;
  /** A typed rate always wins (section 4.2). */
  manual?: string | null;
}

/**
 * Manual, else the provider lock from the cache when it is final (offline or before today's rate
 * exists it is not), else a provisional rate (`nearestCachedRate`), else `needs-manual`.
 */
export function chooseDraftRate(input: DraftRateInput): RateChoice {
  const { table, date, currency, baseCurrency } = input;
  const manual = input.manual?.trim() ?? '';
  try {
    if (manual !== '') {
      const lock = chooseRate({ manual, lock: { status: 'missing', reason: 'NO_RATE_IN_WINDOW' } });
      return lock.status === 'locked' ? ready(lock) : { status: 'needs-manual' };
    }
  } catch (error) {
    if (error instanceof FxError) return { status: 'manual-invalid', code: error.code };
    throw error;
  }
  try {
    const locked = lockRate({ table, expenseDate: date, from: currency, to: baseCurrency });
    const final =
      locked.status === 'locked' && rateIsFinal(table, date, currency, baseCurrency)
        ? locked
        : ({ status: 'missing', reason: 'NO_RATE_IN_WINDOW' } as const);
    const cached =
      final.status === 'locked' ? null : nearestCachedRate(table, date, currency, baseCurrency);
    const lock = chooseRate({ lock: final, provisional: cached });
    return lock.status === 'locked' ? ready(lock) : { status: 'needs-manual' };
  } catch (error) {
    // A bad date or an unknown currency: nothing usable in the cache.
    if (error instanceof FxError || error instanceof MoneyError) return { status: 'needs-manual' };
    throw error;
  }
}

function ready(lock: { rate: string; source: RateSource; rateDate: string | null }): ReadyRate {
  return { status: 'ready', rate: lock.rate, source: lock.source, rateDate: lock.rateDate };
}

export async function chooseCachedRate(
  db: BalanceDb,
  input: Omit<DraftRateInput, 'table'>,
): Promise<RateChoice> {
  return chooseDraftRate({ ...input, table: await loadRateTable(db) });
}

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

const DEFAULT_CATEGORY_ID = categoryById('other').entityId;

/** The add and edit form as the person sees it: text fields and choices. */
export interface ExpenseDraft {
  /** Always positive; `refund` makes it negative (D31), for a saved refund entered on its own. */
  amount: string;
  refund: boolean;
  title: string;
  /** The one payer, while `payers.several` is false. */
  payerId: string;
  payers: PayersDraft;
  /** `YYYY-MM-DD` in the group time zone. */
  date: string;
  categoryId: string;
  /** False while the category follows the description (D41); a saved expense's never does. */
  categoryTouched: boolean;
  split: SplitDraft;
  /** False while the split is the default. */
  splitTouched: boolean;
  /** The preset the split came from (F07). */
  presetId: string | null;
  /** The split was changed by hand: the preset is no longer applied. */
  presetEdited: boolean;
}

export interface ExpenseContext {
  currency: string;
  groupMemberIds: readonly string[];
  /** A currency other than the group's (F04): base amounts follow from the rate (section 4.3). */
  foreign?: { baseCurrency: string; rate: ReadyRate };
  /** A scanned receipt: lines nobody has yet save as an open receipt (I21). */
  openReceipt?: boolean;
}

export function newExpenseDraft(input: {
  date: string;
  payerId: string;
  participantIds: readonly string[];
}): ExpenseDraft {
  return {
    amount: '',
    refund: false,
    title: '',
    payerId: input.payerId,
    payers: newPayersDraft(),
    date: input.date,
    categoryId: DEFAULT_CATEGORY_ID,
    categoryTouched: false,
    split: newSplitDraft(input.participantIds),
    splitTouched: false,
    presetId: null,
    presetEdited: false,
  };
}

/** Form values of a saved expense, for the edit screen. */
export function draftFromExpense(data: ExpenseCreatedPayload, currency: string): ExpenseDraft {
  const labels = Object.fromEntries(data.items.map((i) => [i.id, i.label]));
  return {
    amount: amountToInputText(data.amount, currency),
    refund: data.amount < 0,
    title: data.title,
    ...paidByFromLines(data.payers, { total: data.amount, currency }),
    date: data.expense_date,
    categoryId: data.category_id,
    categoryTouched: true,
    split:
      data.split.method === 'item'
        ? draftFromSplit(data.split, currency, labels)
        : {
            ...draftFromSplit(data.split, currency, labels),
            items: itemsFromRows(data.items, currency),
          },
    splitTouched: true,
    presetId: data.preset_id,
    // A saved split is never replaced by the preset on its own.
    presetEdited: true,
  };
}

export type TitleError = 'title' | 'titleLong' | 'titleChars';

export interface ExpenseEvaluation {
  /** Signed total in minor units, or null while the amount field is not valid. */
  total: number | null;
  amountError: { error: AmountError; digits: number } | null;
  titleError: TitleError | null;
  dateError: boolean;
  /** One payer who is not in the group. */
  payerError: boolean;
  /** Null while one payer is chosen. */
  payers: PayersEvaluation | null;
  split: SplitEvaluation;
  valid: boolean;
}

/** For an expense, a recurring bill or a scanned receipt. */
export function titleErrorOf(text: string): TitleError | null {
  const title = text.trim();
  if (title === '') return 'title';
  if ([...title].length > MAX_TITLE_LENGTH) return 'titleLong';
  return nameProblem(title, MAX_TITLE_LENGTH) === 'chars' ? 'titleChars' : null;
}

/** Check every field of the form. The split is evaluated by core. */
export function evaluateExpense(draft: ExpenseDraft, ctx: ExpenseContext): ExpenseEvaluation {
  const parsed = parseAmountText(draft.amount, ctx.currency);
  const amountError = parsed.ok ? null : { error: parsed.error, digits: parsed.digits };
  const total = !parsed.ok
    ? null
    : draft.refund
      ? negate(money(parsed.amount, ctx.currency)).amount
      : parsed.amount;
  const titleError = titleErrorOf(draft.title);
  const dateError = !IsoDate.safeParse(draft.date).success;
  const several = draft.payers.several;
  const payerError = !several && !ctx.groupMemberIds.includes(draft.payerId);
  const payers = several
    ? evaluatePayers(draft.payers, {
        total,
        currency: ctx.currency,
        groupMemberIds: ctx.groupMemberIds,
      })
    : null;
  const split = evaluateSplit(draft.split, {
    total,
    refund: draft.refund,
    currency: ctx.currency,
    groupMemberIds: ctx.groupMemberIds,
    ...(ctx.openReceipt === true ? { openReceipt: true } : {}),
  });
  return {
    total,
    amountError,
    titleError,
    dateError,
    payerError,
    payers,
    split,
    valid:
      amountError === null &&
      titleError === null &&
      !dateError &&
      !payerError &&
      (payers?.valid ?? true) &&
      split.valid,
  };
}

/** Discount, tax, fee and tip rows, each when above 0. An unnamed fee is "Service charge". */
function extraRows(amounts: {
  discount?: number;
  tax: number;
  fees: { name?: string | undefined; amount: number }[];
  tip: number;
}) {
  const row = (kind: Item['kind'], label: string, amount = 0): Item[] =>
    amount > 0 ? [{ id: ItemId.parse(newId()), kind, label, amount, assignee_ids: [] }] : [];
  return [
    ...row('discount', t.common.discount, amounts.discount),
    ...row('tax', t.common.tax, amounts.tax),
    ...amounts.fees.flatMap((fee) =>
      row('service', fee.name ?? t.receipt.detail.service, fee.amount),
    ),
    ...row('tip', t.common.tipOrService, amounts.tip),
  ];
}

/**
 * An item split saves its lines with who had each. Any other split still saves the Items tab's
 * list (a scanned receipt split equally) with no one on the lines: each line with a name and a
 * valid price, then the receipt's discount, tax, fees and tip.
 */
function itemRows(draft: SplitDraft, evaluation: SplitEvaluation, currency: string): Item[] {
  if (draft.method === 'item') {
    if (evaluation.split?.method !== 'item') return [];
    const { inputs } = evaluation.split;
    const rows = draft.items.lines.map((line, i) => ({
      id: inputs.items[i]?.item_id ?? ItemId.parse(newId()),
      kind: 'item' as const,
      label: line.name.trim(),
      amount: inputs.items[i]?.price ?? 0,
      assignee_ids: inputs.items[i]?.assignees.map((a) => a.member_id) ?? [],
    }));
    return [
      ...rows,
      ...extraRows({ tax: inputs.tax, fees: [...receiptFees(inputs)], tip: inputs.tip }),
    ];
  }
  const { items } = draft;
  const rows = items.lines.flatMap((line): Item[] => {
    const label = line.name.trim();
    const amount = linePrice(line, currency);
    if (label === '' || amount === null) return [];
    return [{ id: ItemId.parse(line.id), kind: 'item', label, amount, assignee_ids: [] }];
  });
  if (rows.length === 0) return [];
  return [
    ...rows,
    ...extraRows({
      discount: extraAmount(items, 'discount', currency),
      tax: optionalMinor(items.tax, currency) ?? 0,
      fees: feeAmounts(items, currency).map(({ fee, amount }) => ({
        ...(fee.name.trim() === '' ? {} : { name: fee.name.trim() }),
        amount,
      })),
      tip: extraAmount(items, 'tip', currency),
    }),
  ];
}

/** The Items tab of a saved expense not split by items: the saved list, no one on the lines. */
function itemsFromRows(rows: readonly Item[], currency: string): ItemsDraft {
  const text = (kind: Item['kind']) => {
    const amount = rows.find((r) => r.kind === kind)?.amount ?? 0;
    return amount === 0 ? '' : amountToInputText(amount, currency);
  };
  return {
    lines: rows
      .filter((r) => r.kind === 'item')
      .map((r) => ({
        id: r.id,
        name: r.label,
        price: `${r.amount < 0 ? '-' : ''}${amountToInputText(r.amount, currency)}`,
        assignees: [],
      })),
    discount: text('discount'),
    tax: text('tax'),
    taxIncluded: false,
    tip: text('tip'),
    // A fee row saved under the plain name is an unnamed fee.
    fees: rows
      .filter((r) => r.kind === 'service')
      .map((r) => ({
        ...feeDraft({ amount: r.amount, split: defaultServiceSplit() }, currency),
        name: r.label === t.receipt.detail.service ? '' : r.label,
      })),
  };
}

export class ExpenseDraftError extends Error {}

type BaseLine = { member_id: string; amount: number; base_amount: number };

interface RateFields {
  rate?: string;
  rate_source?: string;
  rate_date?: string;
  base_amount?: number;
}

/** The rate fields and base amounts: none and equal amounts in the group currency (I12). */
function foreignRate(
  ctx: ExpenseContext,
  total: number,
  lines: { payers: BaseLine[]; shares: BaseLine[] },
): { fields: RateFields; payers: BaseLine[]; shares: BaseLine[] } {
  const foreign = ctx.foreign;
  if (foreign === undefined || foreign.baseCurrency === ctx.currency)
    return { fields: {}, ...lines };
  let converted;
  try {
    converted = convertExpenseLines({
      amount: total,
      currency: ctx.currency,
      baseCurrency: foreign.baseCurrency,
      rate: foreign.rate.rate,
      ...lines,
    });
  } catch (error) {
    if (error instanceof FxError) throw new ExpenseDraftError(error.message);
    throw error;
  }
  return {
    fields: {
      rate: foreign.rate.rate,
      rate_source: foreign.rate.source,
      ...(foreign.rate.rateDate === null ? {} : { rate_date: foreign.rate.rateDate }),
      base_amount: converted.base_amount,
    },
    payers: converted.payers,
    shares: converted.shares,
  };
}

/**
 * The full expense state for `expense.created` or `expense.updated`. `base` is the saved expense
 * when editing, so fields this form does not edit (note, recurring link) stay. Throws
 * `ExpenseDraftError` when the draft is not valid or breaks an invariant.
 */
export function buildExpensePayload(
  draft: ExpenseDraft,
  ctx: ExpenseContext,
  base?: ExpenseCreatedPayload,
): ExpenseCreatedPayload {
  const evaluation = evaluateExpense(draft, ctx);
  const { total, split } = evaluation;
  if (!evaluation.valid || total === null || split.split === null || split.shares === null) {
    throw new ExpenseDraftError('The expense is not valid');
  }
  const payerLines = evaluation.payers
    ? evaluation.payers.lines
    : [{ member_id: draft.payerId, amount: total }];
  if (payerLines === null) throw new ExpenseDraftError('The payers are not valid');
  // An open receipt's shares are its payer lines until every line has a member (I21).
  const shareLines = split.open === true ? payerLines : split.shares;
  const withBase = (l: { member_id: string; amount: number }) => ({ ...l, base_amount: l.amount });
  const {
    fields: rateFields,
    payers,
    shares,
  } = foreignRate(ctx, total, {
    payers: payerLines.map(withBase),
    shares: shareLines.map(withBase),
  });
  const candidate: Record<string, unknown> = {
    recurring_bill_id: null,
    occurrence_date: null,
    note: null,
    ...base,
    preset_id: draft.presetId,
    title: draft.title.trim(),
    expense_date: draft.date,
    category_id: draft.categoryId,
    amount: total,
    currency: ctx.currency,
    rate: '1',
    rate_source: 'provider',
    base_amount: total,
    payers,
    split: split.split,
    shares,
    items: itemRows(draft.split, split, ctx.currency),
    ...rateFields,
  };
  if (rateFields.rate_date === undefined) delete candidate.rate_date;
  // A new amount on a run of a varying bill is the real bill: it stops being an estimate.
  if (base?.estimate === true && total !== base.amount) delete candidate.estimate;
  const parsed = ExpenseCreatedPayload.safeParse(candidate);
  if (!parsed.success) throw new ExpenseDraftError(parsed.error.message);
  const violations: InvariantViolation[] = validateExpenseInvariants(parsed.data, {
    baseCurrency: ctx.foreign?.baseCurrency ?? ctx.currency,
  });
  if (violations.length > 0) throw new ExpenseDraftError(violations[0]?.message ?? 'Invalid');
  return parsed.data;
}

/* The Refund step (D39): what the person typed, and what shows from it. Core plans every amount. */

type Line = { member_id: string; amount: number };

export interface RefundDraft {
  amount: string;
  date: string;
  note: string;
  /** Null: back to the payers in proportion. Otherwise the receivers picked by hand. */
  receivers: PaidBy | null;
  /** True after a save attempt: errors of empty fields show. */
  attempted: boolean;
}

/** All that is left, refunded today, to the payers in proportion. */
export function newRefundDraft(remaining: number, currency: string, today: string): RefundDraft {
  return {
    amount: amountToInputText(remaining, currency),
    date: today,
    note: '',
    receivers: null,
    attempted: false,
  };
}

export interface RefundView {
  /** The amount typed, while it is valid and not more than is left. */
  value: number | null;
  /** Signed total: the payers' lines of a refund are negative. */
  total: number | null;
  /** The check of hand-picked receivers, or null while there is one. */
  evaluation: ReturnType<typeof evaluatePayers> | null;
  /** The members, and any payer no longer in the group, so no line is lost. */
  members: MemberOption[];
  errors: { noteError: string | null; dateError: string | null; amountError: string | null };
  /** Null while a field is not valid. */
  request: RefundRequest | null;
  /** The default receivers, as core will store them: empty while hand-picked or not valid. */
  preview: Line[];
}

export function refundView(
  state: ProjectionState,
  expense: ExpenseRecord,
  remaining: number,
  draft: RefundDraft,
): RefundView {
  const { currency } = expense.data;
  const parsed = parseAmountText(draft.amount, currency);
  const value = parsed.ok && parsed.amount <= remaining ? parsed.amount : null;
  const total = value === null ? null : -value;
  const { receivers, date } = draft;
  const evaluation =
    receivers?.payers.several === true
      ? evaluatePayers(receivers.payers, {
          total,
          currency,
          groupMemberIds: Object.keys(state.members),
        })
      : null;
  const note = draft.note.trim();
  const e = t.refunds.step.errors;
  // The amount shows its error once typed in or after a save attempt.
  const errors = {
    noteError: [...note].length > MAX_NOTE_LENGTH ? e.note(MAX_NOTE_LENGTH) : null,
    dateError: IsoDate.safeParse(date).success ? null : e.date,
    amountError:
      value === null && (draft.attempted || draft.amount.trim() !== '')
        ? e.amount(formatAmount(remaining, currency))
        : null,
  };
  const fieldsOk = value !== null && errors.noteError === null && errors.dateError === null;
  const who = chosenReceivers(receivers, value, evaluation);
  const live = selectableMembers(state);
  const gone = expense.data.payers
    .map((p) => p.member_id)
    .filter((id) => !live.some((m) => m.id === id));
  return {
    value,
    total,
    evaluation,
    members: [...live, ...gone.map((id) => ({ id, name: memberName(state, id) }))],
    errors,
    request:
      !fieldsOk || who === null
        ? null
        : {
            amount: value,
            date,
            note: note === '' ? null : note,
            ...(who === undefined ? {} : { receivers: who }),
          },
    preview:
      receivers === null && value !== null && errors.dateError === null
        ? plannedReceivers(state, expense.id, value, date)
        : [],
  };
}

/** Undefined for the payers in proportion; null while the hand-picked list does not add up. */
function chosenReceivers(
  receivers: PaidBy | null,
  value: number | null,
  evaluation: RefundView['evaluation'],
): RefundRequest['receivers'] | null {
  if (receivers === null || value === null) return undefined;
  if (!receivers.payers.several) return [{ member_id: receivers.payerId, amount: value }];
  if (evaluation === null || !evaluation.valid || evaluation.lines === null) return null;
  return evaluation.lines.map((l) => ({ member_id: l.member_id, amount: -l.amount }));
}

function plannedReceivers(
  state: ProjectionState,
  expenseId: string,
  amount: number,
  date: string,
): Line[] {
  try {
    return planRefund(state, expenseId, { amount, date, note: null }).payers;
  } catch {
    return [];
  }
}

/** "Change who got it": start from the expense's payers. */
export function receiversFromPayers(payers: readonly Line[]): PaidBy {
  return paidByFromLines(payers);
}

/*
 * The Add and Edit expense form without React: the form it opens with, how each change moves the
 * draft on (a preset fills the split, a new description picks the category), and its save.
 */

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
