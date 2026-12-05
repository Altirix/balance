import {
  ReceiptError,
  checkReceiptTotal,
  normalizeTaxCode,
  normalizeTaxRate,
  receiptDraftFromScan,
  resolveReceiptTotal,
  scanTaxWarnings,
  type ReceiptDraft,
  type ReceiptErrorCode,
  type ReceiptMismatchResolution,
  type ReceiptScanInput,
  type ReceiptTotalCheck,
} from '@balance/core';
import {
  MAX_ITEM_LABEL_LENGTH,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_TAX_GROUPS,
  MAX_TITLE_LENGTH,
  categoryById,
  IsoDate,
  newId,
  type ScanDraft,
  type ScanWarning,
} from '@balance/schema';
import { nameProblem } from '../../group/name-check';
import { t } from '../../i18n';
import { amountToInputText } from '../expenses/format';
import { parseAmountText, type AmountError } from '../expenses/money-input';
import {
  enterSeveral,
  evaluatePayers,
  newPayersDraft,
  type PayersDraft,
  type PayersEvaluation,
} from '../expenses/payers-draft';

/** A line is an item, or a discount line (a coupon). A discount is typed as a positive amount. */
export type LineKind = 'item' | 'discount';

/** Warnings of the scan that belong to one line. They go away when that field is edited. */
export type LineWarningCode =
  | 'item_price_invalid'
  | 'item_name_missing'
  | 'quantity_not_whole'
  /** The price is far above the other lines (M5 review, U11). Check it against the receipt. */
  | 'item_amount_outlier'
  /** The tax code of this line is not in the tax table, or the reader told it from the table. */
  | 'tax_code_unknown'
  | 'tax_code_inferred'
  /** On-device reader: this line was read with low confidence. Check it against the receipt. */
  | 'item_check';

/** Which path made the draft: the reader on the device, the server, or typing by hand. */
export type ReviewSource = 'device' | 'server' | 'hand';

/** Parser warnings of the on-device reader that are not item or field warnings. */
export type ReviewNote =
  'low_confidence' | 'line_unparsed' | 'amount_corrected' | 'subtotal_mismatch' | 'input_truncated';

/** Extra facts of an on-device draft. */
export interface DeviceReviewExtras {
  checkItems: readonly number[];
  checkLines: readonly string[];
  notes: readonly ReviewNote[];
  suggestServer: boolean;
}

/** One line of the review as the person sees it: text fields. */
export interface ReviewLine {
  /** Stable key for the list. Not an item ID. */
  key: string;
  kind: LineKind;
  name: string;
  /** Whole number text, or empty for none. Display only. */
  quantity: string;
  /** Price of the whole line, positive, as text. For an item it is the price before its coupon. */
  price: string;
  /** Coupon taken off the line, positive, as text. Empty for none. Items only. */
  coupon: string;
  /** Tax code of the line (a code of the tax table), or empty for none. Items only. */
  taxCode: string;
  warnings: LineWarningCode[];
}

/** One row of the tax table of the review (04 section 3.11): text fields. */
export interface ReviewTaxGroup {
  /** Stable key for the list. */
  key: string;
  /** Tax code, 1 to 4 upper-case letters or digits. */
  code: string;
  /** Percent text such as `20` or `8.875`, or empty. */
  rate: string;
  /** Tax of the group as text, or empty when only the rate is known. */
  tax: string;
  /** Net printed in the tax table, for the check. Not edited. */
  printedNet: number | null;
}

/** The review of a receipt: a scan draft or typed lines, and the fields of the expense. */
export interface ReviewState {
  lines: ReviewLine[];
  /** Counter for the next line key. */
  nextKey: number;
  currency: string;
  tax: string;
  taxIncluded: boolean;
  /** The tax table: tax of each code (04 section 3.11). Empty for a receipt with one tax line. */
  taxGroups: ReviewTaxGroup[];
  /** Counter for the next tax row key. */
  nextGroupKey: number;
  /** Printed number of items, for a check. Null when none was read. */
  printedItemCount: number | null;
  /** Printed savings (coupons and discounts), positive, for a check. Null when none was read. */
  printedSavings: number | null;
  service: string;
  tip: string;
  /** Total printed on the receipt, or empty when unknown. */
  total: string;
  /** Warnings of the scan that are not about one line. Shown beside their field. */
  warnings: ScanWarning[];
  /** True when the lines came from a scan (the keep photo choice makes sense). */
  scanned: boolean;
  /** Which path made the draft. */
  source: ReviewSource;
  /** Text of the receipt lines to check (on-device reader). Plain text only. */
  checkLines: string[];
  /** Parser notes of the on-device reader. */
  notes: ReviewNote[];
  /** True when the app should offer "Try the server instead". */
  suggestServer: boolean;
  keepPhoto: boolean;
  title: string;
  date: string;
  categoryId: string;
  payerId: string;
  payers: PayersDraft;
}

/** Group values that a new review starts with. */
export interface ReviewDefaults {
  date: string;
  payerId: string;
  currency: string;
}

export const LINE_WARNINGS: readonly LineWarningCode[] = [
  'item_price_invalid',
  'item_name_missing',
  'quantity_not_whole',
  'item_amount_outlier',
  'item_check',
  'tax_code_unknown',
  'tax_code_inferred',
];

function baseState(defaults: ReviewDefaults): ReviewState {
  return {
    lines: [],
    nextKey: 1,
    currency: defaults.currency,
    tax: '',
    taxIncluded: false,
    taxGroups: [],
    nextGroupKey: 1,
    printedItemCount: null,
    printedSavings: null,
    service: '',
    tip: '',
    total: '',
    warnings: [],
    scanned: false,
    source: 'hand',
    checkLines: [],
    notes: [],
    suggestServer: false,
    keepPhoto: false,
    title: '',
    date: defaults.date,
    categoryId: categoryById('other').entityId,
    payerId: defaults.payerId,
    payers: newPayersDraft(),
  };
}

/** A blank line. */
export function newLine(state: ReviewState, kind: LineKind = 'item'): ReviewState {
  const line: ReviewLine = {
    key: `l${state.nextKey}`,
    kind,
    name: '',
    quantity: '',
    price: '',
    coupon: '',
    taxCode: '',
    warnings: [],
  };
  return { ...state, lines: [...state.lines, line], nextKey: state.nextKey + 1 };
}

/** The review for "Enter the items by hand": one empty line, no scan values. */
export function emptyReview(defaults: ReviewDefaults): ReviewState {
  return newLine(baseState(defaults));
}

/** Text of a minor amount for a field, empty for 0 (an absent value). */
function amountText(minor: number | undefined, currency: string): string {
  return minor === undefined || minor === 0 ? '' : amountToInputText(minor, currency);
}

/**
 * The review of a scan draft. Every scanned value becomes plain text in a field. A receipt
 * discount becomes a discount line. A warning with an index goes to its line.
 */
export function reviewFromScan(
  draft: ScanDraft,
  warnings: readonly ScanWarning[],
  defaults: ReviewDefaults,
  device?: DeviceReviewExtras,
): ReviewState {
  const currency = draft.currency;
  let state: ReviewState = {
    ...baseState(defaults),
    currency,
    scanned: true,
    source: device === undefined ? 'server' : 'device',
    checkLines: device === undefined ? [] : [...device.checkLines],
    notes: device === undefined ? [] : [...device.notes],
    suggestServer: device?.suggestServer ?? false,
  };
  for (const [i, item] of draft.items.entries()) {
    state = newLine(state);
    const line = state.lines[state.lines.length - 1] as ReviewLine;
    const own = warnings.flatMap((w) =>
      w.index === i && (LINE_WARNINGS as readonly string[]).includes(w.code)
        ? [w.code as LineWarningCode]
        : [],
    );
    line.name = item.name;
    line.quantity = item.quantity > 1 ? String(item.quantity) : '';
    line.price = item.line_minor === 0 ? '' : amountToInputText(item.line_minor, currency);
    line.coupon = amountText(item.coupon_minor, currency);
    line.taxCode = item.tax_code ?? '';
    line.warnings = device?.checkItems.includes(i) ? [...own, 'item_check'] : own;
  }
  if (draft.discount_minor > 0) {
    state = newLine(state, 'discount');
    const line = state.lines[state.lines.length - 1] as ReviewLine;
    line.name = t.scan.review.discountName;
    line.price = amountToInputText(draft.discount_minor, currency);
  }
  return {
    ...state,
    tax: amountText(draft.tax_minor, currency),
    taxIncluded: draft.tax_included === true,
    taxGroups: (draft.tax_groups ?? []).map((g, i) => ({
      key: `g${i + 1}`,
      code: g.code,
      rate: g.rate ?? '',
      tax: g.tax_minor === undefined ? '' : amountToInputText(g.tax_minor, currency),
      printedNet: g.net_minor ?? null,
    })),
    nextGroupKey: (draft.tax_groups ?? []).length + 1,
    printedItemCount: draft.item_count ?? null,
    printedSavings: draft.savings_minor ?? null,
    service: amountText(draft.service_minor, currency),
    tip: amountText(draft.tip_minor, currency),
    total: amountText(draft.total_minor ?? undefined, currency),
    warnings: warnings.filter((w) => w.index === undefined || !isLineWarning(w)),
  };
}

function isLineWarning(w: ScanWarning): boolean {
  return (LINE_WARNINGS as readonly string[]).includes(w.code);
}

/** Change one line. A warning of an edited field goes away. */
export function editLine(
  state: ReviewState,
  key: string,
  change: Partial<Pick<ReviewLine, 'name' | 'quantity' | 'price' | 'coupon' | 'taxCode'>>,
): ReviewState {
  return {
    ...state,
    lines: state.lines.map((l) => {
      if (l.key !== key) return l;
      const cleared = new Set<LineWarningCode>();
      if (change.name !== undefined) cleared.add('item_name_missing');
      if (change.quantity !== undefined) cleared.add('quantity_not_whole');
      if (change.price !== undefined) {
        cleared.add('item_price_invalid');
        cleared.add('item_amount_outlier');
      }
      if (change.taxCode !== undefined) {
        cleared.add('tax_code_unknown');
        cleared.add('tax_code_inferred');
      }
      if (change.name !== undefined || change.price !== undefined) cleared.add('item_check');
      return { ...l, ...change, warnings: l.warnings.filter((w) => !cleared.has(w)) };
    }),
  };
}

/** Remove one line. */
export function deleteLine(state: ReviewState, key: string): ReviewState {
  return { ...state, lines: state.lines.filter((l) => l.key !== key) };
}

/** True while one more line fits. */
export function canAddLine(state: ReviewState): boolean {
  return state.lines.length < MAX_RECEIPT_ITEMS;
}

/** A parsed amount field problem. */
export interface FieldIssue {
  error: AmountError;
  digits: number;
}

/** Fields of the expense that are checked here, beside the scan values. */
export interface ReviewContext {
  groupMemberIds: readonly string[];
}

/** What the review says about itself now. Every value is derived, never stored. */
export interface ReviewEvaluation {
  lineIssues: Record<string, { name?: true; price?: FieldIssue; quantity?: true }>;
  fieldIssues: Partial<Record<'tax' | 'service' | 'tip' | 'total', FieldIssue>>;
  /** The scan input for core, or null while a field has a problem. */
  input: ReceiptScanInput | null;
  draft: ReceiptDraft | null;
  /** Why core refuses the draft (no lines, too many lines, a bad amount), or null. */
  structure: ReceiptErrorCode | null;
  check: ReceiptTotalCheck | null;
  /** Lines plus tax, service, tip, minus discount. Null while the draft cannot be made. */
  computed: number | null;
  titleError: 'title' | 'titleLong' | 'titleChars' | null;
  dateError: boolean;
  payerError: boolean;
  payers: PayersEvaluation | null;
  /** True when the receipt can be saved (a rate for a foreign currency is checked by the screen). */
  ready: boolean;
}

function parseOptional(text: string, currency: string) {
  return parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
}

/** Checks every field of the review. Money maths is core's (`receiptDraftFromScan`). */
export function evaluateReview(state: ReviewState, ctx: ReviewContext): ReviewEvaluation {
  const { currency } = state;
  const lineIssues: ReviewEvaluation['lineIssues'] = {};
  const items: { name: string; quantity: number | null; line_minor: number }[] = [];
  let amountsOk = true;

  for (const line of state.lines) {
    const issue: ReviewEvaluation['lineIssues'][string] = {};
    const price = parseAmountText(line.price, currency);
    if (!price.ok) {
      issue.price = { error: price.error, digits: price.digits };
      amountsOk = false;
    }
    const name = line.name.trim();
    if (name !== '' && nameProblem(name, MAX_ITEM_LABEL_LENGTH) !== null) {
      issue.name = true;
      amountsOk = false;
    }
    const q = line.quantity.trim();
    if (q !== '' && !/^[1-9]\d{0,3}$/.test(q)) {
      issue.quantity = true;
      amountsOk = false;
    }
    if (issue.name || issue.price || issue.quantity) lineIssues[line.key] = issue;
    if (price.ok) {
      items.push({
        name: line.name,
        quantity: q === '' || issue.quantity ? null : Number(q),
        line_minor: line.kind === 'discount' ? -price.amount : price.amount,
      });
    }
  }

  const fieldIssues: ReviewEvaluation['fieldIssues'] = {};
  const side = (field: 'tax' | 'service' | 'tip'): number => {
    const parsed = parseOptional(state[field], currency);
    if (!parsed.ok) {
      fieldIssues[field] = { error: parsed.error, digits: parsed.digits };
      amountsOk = false;
      return 0;
    }
    return parsed.amount;
  };
  const tax = side('tax');
  const service = side('service');
  const tip = side('tip');
  let total: number | null = null;
  if (state.total.trim() !== '') {
    const parsed = parseOptional(state.total, currency);
    if (parsed.ok) total = parsed.amount;
    else {
      fieldIssues.total = { error: parsed.error, digits: parsed.digits };
      amountsOk = false;
    }
  }

  const input: ReceiptScanInput | null = amountsOk
    ? {
        currency,
        items,
        tax_minor: tax,
        tax_included: state.taxIncluded,
        service_minor: service,
        tip_minor: tip,
        discount_minor: 0,
        total_minor: total,
      }
    : null;

  let draft: ReceiptDraft | null = null;
  let structure: ReceiptErrorCode | null = null;
  let check: ReceiptTotalCheck | null = null;
  if (input !== null) {
    try {
      draft = receiptDraftFromScan(input, { newItemId: newId });
      check = checkReceiptTotal(draft);
    } catch (error) {
      if (!(error instanceof ReceiptError)) throw error;
      structure = error.code;
    }
  }
  const computed = check === null ? null : check.computed;

  const title = state.title.trim();
  let titleError: ReviewEvaluation['titleError'] = null;
  if (title === '') titleError = 'title';
  else if ([...title].length > MAX_TITLE_LENGTH) titleError = 'titleLong';
  else if (nameProblem(title, MAX_TITLE_LENGTH) === 'chars') titleError = 'titleChars';
  const dateError = !IsoDate.safeParse(state.date).success;
  const several = state.payers.several;
  const payerError = !several && !ctx.groupMemberIds.includes(state.payerId);
  const payers = several
    ? evaluatePayers(state.payers, {
        total: computed,
        currency,
        groupMemberIds: ctx.groupMemberIds,
      })
    : null;

  const ready =
    draft !== null &&
    check !== null &&
    check.kind !== 'mismatch' &&
    check.computed > 0 &&
    titleError === null &&
    !dateError &&
    !payerError &&
    (payers?.valid ?? true);
  return {
    lineIssues,
    fieldIssues,
    input,
    draft,
    structure,
    check,
    computed,
    titleError,
    dateError,
    payerError,
    payers,
    ready,
  };
}

/** Starts "Several people paid" with the receipt total, as the expense form does. */
export function startSeveralPayers(state: ReviewState, total: number | null): ReviewState {
  return { ...state, payers: enterSeveral(state.payerId, total, state.currency) };
}

/**
 * Applies one of the two fixes of core `resolveReceiptTotal` to the review.
 * - `adjustment_line`: adds the line core makes. A line below 0 is a discount line.
 * - `use_computed_total`: the printed total becomes the sum of the lines.
 * Returns the state unchanged when there is no mismatch.
 */
export function applyTotalFix(
  state: ReviewState,
  evaluation: ReviewEvaluation,
  fix: ReceiptMismatchResolution,
): ReviewState {
  const { draft, check } = evaluation;
  if (draft === null || check === null || check.kind !== 'mismatch') return state;
  const resolved = resolveReceiptTotal(draft, fix, {
    newItemId: newId,
    name: t.scan.review.adjustmentName,
  });
  if (fix === 'use_computed_total') {
    return {
      ...state,
      total: amountToInputText(resolved.statedTotal ?? check.computed, state.currency),
    };
  }
  const added = resolved.lines[resolved.lines.length - 1];
  if (added === undefined || resolved.lines.length === draft.lines.length) return state;
  const next = newLine(state, added.price < 0 ? 'discount' : 'item');
  const line = next.lines[next.lines.length - 1] as ReviewLine;
  line.name = added.name;
  line.price = amountToInputText(Math.abs(added.price), state.currency);
  return next;
}

/** Warnings of the scan for one place on the screen, in a fixed text each. */
export type WarningPlace =
  'general' | 'currency' | 'tax' | 'service' | 'tip' | 'discount' | 'total';

/** Which place shows a receipt level warning. */
export function warningPlace(w: ScanWarning): WarningPlace {
  switch (w.code) {
    case 'currency_differs':
    case 'currency_unknown':
      return 'currency';
    case 'tax_included_unknown':
      return 'tax';
    case 'total_mismatch':
    case 'total_missing':
      return 'total';
    case 'amount_invalid':
      return w.field === undefined ? 'general' : w.field === 'tax' ? 'tax' : w.field;
    default:
      return 'general';
  }
}
