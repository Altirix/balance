import {
  ReceiptError,
  checkReceiptTotal,
  normalizeTaxCode,
  normalizeTaxRate,
  receiptDraftFromScan,
  scanTaxWarnings,
  type ReceiptDraft,
  type ReceiptScanInput,
} from '@balance/core';
import { type ItemPosition } from '@balance/receipt-reader';
import {
  MAX_ITEM_LABEL_LENGTH,
  categoryById,
  IsoDate,
  newId,
  type ScanDraft,
  type ScanWarning,
  type ServiceSplit,
} from '@balance/schema';
import { nameProblem } from '../../group/name-check';
import { evaluatePayers, newPayersDraft, type PayersDraft, titleErrorOf } from '../expenses/form';
import { t } from '../../i18n';
import { amountToInputText } from '../../components/money';
import {
  type AmountError,
  defaultServiceSplit,
  parseAmountText,
  serviceSplitProblem,
} from '../expenses/split';

export type LineKind = 'item' | 'discount';

/** Warnings of the scan that belong to one line, and the fields whose edit clears each one. */
const LINE_WARNING_FIELDS = {
  item_price_invalid: ['price'],
  item_name_missing: ['name'],
  quantity_not_whole: ['quantity'],
  item_amount_outlier: ['price'],
  item_check: ['name', 'price'],
  tax_code_unknown: ['taxCode'],
  tax_code_inferred: ['taxCode'],
} as const satisfies Record<string, readonly (keyof LineFields)[]>;

export type LineWarningCode = keyof typeof LINE_WARNING_FIELDS;
const isLineWarningCode = (code: string): code is LineWarningCode =>
  Object.hasOwn(LINE_WARNING_FIELDS, code);
export const LINE_WARNINGS: readonly LineWarningCode[] =
  Object.keys(LINE_WARNING_FIELDS).filter(isLineWarningCode);

type ReviewSource = 'device' | 'server' | 'hand';

export const REVIEW_NOTES = [
  'low_confidence',
  'line_unparsed',
  'amount_corrected',
  'subtotal_mismatch',
  'input_truncated',
] as const;
export type ReviewNote = (typeof REVIEW_NOTES)[number];

/** What a stitch of several photos tells the review. Text and numbers only, never the photos. */
export interface ReviewMerge {
  photos: number;
  /** 1-based photo numbers, with the kind of failure. */
  unreadable: { photo: number; reason: string }[];
  messages: string[];
  pieces?: ReviewPieces;
}

/**
 * Where the parts came from when they were not photos. `pictured`: 1-based pages read like
 * photos. `image`: the PDF held one long picture of the receipt.
 */
export type ReviewPieces =
  | { kind: 'pdf'; pages: number; pictured: readonly number[]; image: boolean }
  | { kind: 'screenshot'; strips: number };

export interface DeviceReviewExtras {
  checkItems: readonly number[];
  checkLines: readonly string[];
  unreadLines?: readonly string[];
  notes: readonly ReviewNote[];
  suggestServer: boolean;
  readerNotes?: readonly string[];
  merge?: ReviewMerge | null;
  positions?: readonly (ItemPosition | null)[];
}

export interface ReviewLine {
  key: string;
  kind: LineKind;
  name: string;
  quantity: string;
  /** Price of the whole line, before its coupon. */
  price: string;
  coupon: string;
  taxCode: string;
  warnings: LineWarningCode[];
  rowId?: string;
  position?: ItemPosition;
  /** The scan item of the line, -1 for the scan's discount line. Absent for a line by hand. */
  scanIndex?: number;
}

type LineFields = Pick<ReviewLine, 'name' | 'quantity' | 'price' | 'coupon' | 'taxCode'>;

export interface ReviewTaxGroup {
  key: string;
  code: string;
  rate: string;
  tax: string;
  /** Net printed in the tax table, for the check. Not edited. */
  printedNet: number | null;
}

export interface ReviewDefaults {
  date: string;
  payerId: string;
  currency: string;
}

export interface ReviewState {
  lines: ReviewLine[];
  nextKey: number;
  currency: string;
  tax: string;
  taxIncluded: boolean;
  taxGroups: ReviewTaxGroup[];
  nextGroupKey: number;
  printedItemCount: number | null;
  printedSavings: number | null;
  service: string;
  serviceSplit: ServiceSplit;
  tip: string;
  total: string;
  warnings: ScanWarning[];
  scanned: boolean;
  source: ReviewSource;
  checkLines: string[];
  unreadLines: string[];
  notes: ReviewNote[];
  suggestServer: boolean;
  readerNotes: string[];
  merge: ReviewMerge | null;
  serverPhotos: number;
  /** "Keep the scanned lines": the processed strips of the device reading. */
  keepPicture: boolean;
  /** "Keep the whole redacted receipt": no crop to the items and totals. */
  keepWhole: boolean;
  keepOriginals: boolean;
  title: string;
  date: string;
  categoryId: string;
  categoryTouched: boolean;
  payerId: string;
  payers: PayersDraft;
}

/** The review for "Enter the items by hand": no lines and no scan values. */
export function emptyReview(defaults: ReviewDefaults): ReviewState {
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
    serviceSplit: defaultServiceSplit(),
    tip: '',
    total: '',
    warnings: [],
    scanned: false,
    source: 'hand',
    checkLines: [],
    unreadLines: [],
    notes: [],
    suggestServer: false,
    readerNotes: [],
    merge: null,
    serverPhotos: 0,
    keepPicture: true,
    keepWhole: false,
    keepOriginals: false,
    title: '',
    date: defaults.date,
    categoryId: categoryById('other').entityId,
    categoryTouched: false,
    payerId: defaults.payerId,
    payers: newPayersDraft(),
  };
}

export function newLine(
  state: ReviewState,
  kind: LineKind = 'item',
  fields: Partial<Omit<ReviewLine, 'key' | 'kind'>> = {},
): ReviewState {
  const line: ReviewLine = {
    key: `l${state.nextKey}`,
    kind,
    name: '',
    quantity: '',
    price: '',
    coupon: '',
    taxCode: '',
    warnings: [],
    ...fields,
  };
  return { ...state, lines: [...state.lines, line], nextKey: state.nextKey + 1 };
}

function amountText(minor: number | null | undefined, currency: string): string {
  return minor === undefined || minor === null || minor === 0
    ? ''
    : amountToInputText(minor, currency);
}

export function scanLineFields(item: ScanDraft['items'][number], currency: string): LineFields {
  return {
    name: item.name,
    quantity: item.quantity > 1 ? String(item.quantity) : '',
    price: amountText(item.line_minor, currency),
    coupon: amountText(item.coupon_minor, currency),
    taxCode: item.tax_code ?? '',
  };
}

export function reviewFromScan(
  draft: ScanDraft,
  warnings: readonly ScanWarning[],
  defaults: ReviewDefaults,
  device?: DeviceReviewExtras,
): ReviewState {
  const currency = draft.currency;
  let state: ReviewState = {
    ...emptyReview(defaults),
    currency,
    scanned: true,
    source: device === undefined ? 'server' : 'device',
    checkLines: [...(device?.checkLines ?? [])],
    unreadLines: [...(device?.unreadLines ?? [])],
    notes: [...(device?.notes ?? [])],
    suggestServer: device?.suggestServer ?? false,
    readerNotes: [...(device?.readerNotes ?? [])],
    merge: device?.merge ?? null,
  };
  for (const [i, item] of draft.items.entries()) {
    const own = warnings.flatMap((w): LineWarningCode[] => {
      const code: string = w.code;
      return w.index === i && isLineWarningCode(code) ? [code] : [];
    });
    if (device?.checkItems.includes(i)) own.push('item_check');
    const position = device?.positions?.[i] ?? null;
    state = newLine(state, 'item', {
      ...scanLineFields(item, currency),
      warnings: own,
      scanIndex: i,
      ...(position === null ? {} : { position }),
    });
  }
  if (draft.discount_minor > 0) {
    state = newLine(state, 'discount', {
      name: t.common.discount,
      price: amountToInputText(draft.discount_minor, currency),
      scanIndex: -1,
    });
  }
  const groups = draft.tax_groups ?? [];
  return {
    ...state,
    tax: amountText(draft.tax_minor, currency),
    taxIncluded: draft.tax_included === true,
    taxGroups: groups.map((g, i) => ({
      key: `g${i + 1}`,
      code: g.code,
      rate: g.rate ?? '',
      tax: g.tax_minor === undefined ? '' : amountToInputText(g.tax_minor, currency),
      printedNet: g.net_minor ?? null,
    })),
    nextGroupKey: groups.length + 1,
    printedItemCount: draft.item_count ?? null,
    printedSavings: draft.savings_minor ?? null,
    service: amountText(draft.service_minor, currency),
    tip: amountText(draft.tip_minor, currency),
    total: amountText(draft.total_minor, currency),
    warnings: warnings.filter((w) => w.index === undefined || !isLineWarningCode(w.code)),
  };
}

interface FieldIssue {
  error: AmountError;
  digits: number;
}

export interface ReviewContext {
  groupMemberIds: readonly string[];
}

/** A coupon of more than its price is `true`. */
interface LineIssue {
  name?: true;
  price?: FieldIssue;
  quantity?: true;
  coupon?: FieldIssue | true;
}

/** `code`: empty or used twice. `rate`: not a percent. */
interface GroupIssue {
  code?: true;
  rate?: true;
  tax?: FieldIssue;
}

export interface ReviewTotals {
  items: number;
  itemCount: number;
  coupons: number;
  discount: number;
  tax: number;
  taxIncluded: boolean;
  service: number;
  tip: number;
  toPay: number;
  groups: { code: string; rate: string | null; net: number; tax: number }[];
}

type ScanItem = ReceiptScanInput['items'][number];
type ScanGroup = NonNullable<ScanDraft['tax_groups']>[number];

const issueOf = (failed: FieldIssue): FieldIssue => ({
  error: failed.error,
  digits: failed.digits,
});

function optionalAmount(text: string, currency: string): { amount: number; issue?: FieldIssue } {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? { amount: parsed.amount } : { amount: 0, issue: issueOf(parsed) };
}

/** Core's tax and count checks on the lines now, less `tax_code_unknown` (the chip offers only codes of the table). */
function liveTaxWarnings(
  input: ReceiptScanInput,
  draft: ReceiptDraft,
  groups: readonly ScanGroup[],
  tax: number,
): ScanWarning[] {
  const scan: ScanDraft = {
    currency: input.currency,
    items: draft.lines.map((l) => ({
      name: l.name,
      quantity: l.quantity ?? 1,
      unit_minor: null,
      line_minor: l.price + (l.coupon ?? 0),
      ...(l.tax_code === null || l.tax_code === undefined ? {} : { tax_code: l.tax_code }),
      ...(l.coupon === undefined ? {} : { coupon_minor: l.coupon }),
    })),
    tax_minor: tax,
    tax_included: draft.tax_included,
    tip_minor: draft.tip,
    discount_minor: draft.discount,
    total_minor: draft.statedTotal,
    ...(groups.length === 0 ? {} : { tax_groups: [...groups] }),
    ...(draft.printedItemCount === undefined || draft.printedItemCount === null
      ? {}
      : { item_count: draft.printedItemCount }),
    ...(draft.printedSavings === undefined || draft.printedSavings === null
      ? {}
      : { savings_minor: draft.printedSavings }),
  };
  return scanTaxWarnings(scan).filter((w) => w.code !== 'tax_code_unknown');
}

function totalsOf(draft: ReceiptDraft, toPay: number): ReviewTotals {
  let items = 0;
  let coupons = 0;
  let itemCount = 0;
  for (const l of draft.lines) {
    items += l.price + (l.coupon ?? 0);
    coupons += l.coupon ?? 0;
    itemCount += l.quantity ?? 1;
  }
  const groups = (draft.tax_groups ?? []).map((g) => ({
    code: g.code,
    rate: g.rate,
    net: draft.lines.reduce((n, l) => n + (l.tax_code === g.code ? l.price : 0), 0),
    tax: g.amount,
  }));
  return {
    items,
    itemCount,
    coupons,
    discount: draft.discount,
    tax: draft.tax,
    taxIncluded: draft.tax_included,
    service: draft.service,
    tip: draft.tip,
    toPay,
    groups,
  };
}

function checkLine(
  line: ReviewLine,
  codes: ReadonlySet<string>,
  currency: string,
): { issue: LineIssue; value: ScanItem | null } {
  const issue: LineIssue = {};
  const price = parseAmountText(line.price, currency);
  if (!price.ok) issue.price = issueOf(price);
  const name = line.name.trim();
  if (name !== '' && nameProblem(name, MAX_ITEM_LABEL_LENGTH) !== null) issue.name = true;
  const q = line.quantity.trim();
  if (q !== '' && !/^[1-9]\d{0,3}$/.test(q)) issue.quantity = true;
  let coupon = 0;
  if (line.kind === 'item' && line.coupon.trim() !== '') {
    const parsed = optionalAmount(line.coupon, currency);
    if (parsed.issue !== undefined) issue.coupon = parsed.issue;
    else if (price.ok && parsed.amount > price.amount) issue.coupon = true;
    else coupon = parsed.amount;
  }
  if (!price.ok) return { issue, value: null };
  const code = line.kind === 'item' && codes.has(line.taxCode) ? line.taxCode : null;
  return {
    issue,
    value: {
      name: line.name,
      quantity: q === '' || issue.quantity ? null : Number(q),
      line_minor: line.kind === 'discount' ? -price.amount : price.amount,
      ...(coupon > 0 ? { coupon_minor: coupon } : {}),
      ...(code === null ? {} : { tax_code: code }),
    },
  };
}

function checkGroup(
  g: ReviewTaxGroup,
  seen: Set<string>,
  currency: string,
): { issue: GroupIssue; value: ScanGroup | null } {
  const issue: GroupIssue = {};
  const code = normalizeTaxCode(g.code);
  if (code === null || seen.has(code)) issue.code = true;
  else seen.add(code);
  const hasRate = g.rate.trim() !== '';
  const rate = hasRate ? normalizeTaxRate(g.rate) : null;
  if (hasRate && rate === null) issue.rate = true;
  let tax: number | null = null;
  if (g.tax.trim() !== '') {
    const parsed = optionalAmount(g.tax, currency);
    if (parsed.issue === undefined) tax = parsed.amount;
    else issue.tax = parsed.issue;
  } else if (!hasRate) {
    issue.tax = { error: 'empty', digits: 0 };
  }
  if (Object.keys(issue).length > 0 || code === null) return { issue, value: null };
  return {
    issue,
    value: {
      code,
      ...(rate === null ? {} : { rate }),
      ...(g.printedNet === null ? {} : { net_minor: g.printedNet }),
      ...(tax === null ? {} : { tax_minor: tax }),
    },
  };
}

function checkRows<Row extends { key: string }, Issue extends object, Value>(
  rows: readonly Row[],
  check: (row: Row) => { issue: Issue; value: Value | null },
): { issues: Record<string, Issue>; values: Value[] } {
  const issues: Record<string, Issue> = {};
  const values: Value[] = [];
  for (const row of rows) {
    const { issue, value } = check(row);
    if (Object.keys(issue).length > 0) issues[row.key] = issue;
    if (value !== null) values.push(value);
  }
  return { issues, values };
}

function checkFields(state: ReviewState) {
  const fieldIssues: Partial<Record<'tax' | 'service' | 'tip' | 'total', FieldIssue>> = {};
  const amountOf = (field: 'tax' | 'service' | 'tip' | 'total'): number => {
    const { amount, issue } = optionalAmount(state[field], state.currency);
    if (issue !== undefined) fieldIssues[field] = issue;
    return amount;
  };
  const tax = amountOf('tax');
  const service = amountOf('service');
  const tip = amountOf('tip');
  const total = state.total.trim() === '' ? null : amountOf('total');
  return { fieldIssues, tax, service, tip, total };
}

function scanInputOf(
  state: ReviewState,
  items: ScanItem[],
  groups: readonly ScanGroup[],
  fields: ReturnType<typeof checkFields>,
): ReceiptScanInput {
  return {
    currency: state.currency,
    items,
    tax_minor: fields.tax,
    tax_included: state.taxIncluded,
    service_minor: fields.service,
    tip_minor: fields.tip,
    discount_minor: 0,
    total_minor: fields.total,
    ...(groups.length === 0
      ? {}
      : {
          // The printed net is only for the live tax checks: with it core would tell codes
          // again for lines that the person set to none.
          tax_groups: groups.map((g) => ({
            code: g.code,
            ...(g.rate === undefined ? {} : { rate: g.rate }),
            ...(g.tax_minor === undefined ? {} : { tax_minor: g.tax_minor }),
          })),
        }),
    ...(state.printedItemCount === null ? {} : { item_count: state.printedItemCount }),
    ...(state.printedSavings === null ? {} : { savings_minor: state.printedSavings }),
  };
}

function coreDraftOf(input: ReceiptScanInput | null, state: ReviewState) {
  if (input === null) return { draft: null, check: null, structure: null };
  try {
    const draft: ReceiptDraft = {
      ...receiptDraftFromScan(input, { newItemId: newId }),
      service_split: state.serviceSplit,
    };
    return { draft, check: checkReceiptTotal(draft), structure: null };
  } catch (error) {
    if (!(error instanceof ReceiptError)) throw error;
    return { draft: null, check: null, structure: error.code };
  }
}

function expenseChecks(
  state: ReviewState,
  ctx: ReviewContext,
  service: number,
  computed: number | null,
) {
  const several = state.payers.several;
  return {
    titleError: titleErrorOf(state.title),
    dateError: !IsoDate.safeParse(state.date).success,
    payerError: !several && !ctx.groupMemberIds.includes(state.payerId),
    serviceSplitError: serviceSplitProblem(state.serviceSplit, service, ctx.groupMemberIds),
    payers: several
      ? evaluatePayers(state.payers, {
          total: computed,
          currency: state.currency,
          groupMemberIds: ctx.groupMemberIds,
        })
      : null,
  };
}

/**
 * Checks every field of the review; money maths is core's. `input`, `draft`, `check`, `computed`
 * and `totals` are null while a field has a problem; `structure` is why core refuses the draft.
 */
export function evaluateReview(state: ReviewState, ctx: ReviewContext) {
  const codes = new Set(state.taxGroups.map((g) => g.code).filter((code) => code !== ''));
  const lines = checkRows(state.lines, (line) => checkLine(line, codes, state.currency));
  const seen = new Set<string>();
  const groups = checkRows(state.taxGroups, (g) => checkGroup(g, seen, state.currency));
  const fields = checkFields(state);
  const amountsOk = [lines.issues, groups.issues, fields.fieldIssues].every(
    (issues) => Object.keys(issues).length === 0,
  );
  const input = amountsOk ? scanInputOf(state, lines.values, groups.values, fields) : null;
  const { draft, check, structure } = coreDraftOf(input, state);
  const computed = check === null ? null : check.computed;
  const ok = input !== null && draft !== null && check !== null;
  const expense = expenseChecks(state, ctx, fields.service, computed);
  const ready =
    ok &&
    check.kind !== 'mismatch' &&
    check.computed > 0 &&
    expense.titleError === null &&
    !expense.dateError &&
    !expense.payerError &&
    !expense.serviceSplitError &&
    (expense.payers?.valid ?? true);
  return {
    lineIssues: lines.issues,
    groupIssues: groups.issues,
    fieldIssues: fields.fieldIssues,
    taxWarnings: ok ? liveTaxWarnings(input, draft, groups.values, fields.tax) : [],
    totals: ok ? totalsOf(draft, check.computed) : null,
    input,
    draft,
    structure,
    check,
    computed,
    ...expense,
    ready,
  };
}

export type WarningPlace =
  'general' | 'currency' | 'tax' | 'service' | 'tip' | 'discount' | 'total';

/** Tax checks run again on every edit: the copy that came with the scan is not shown. */
export const LIVE_TAX_WARNINGS: readonly ScanWarning['code'][] = [
  'tax_groups_mismatch',
  'tax_rate_mismatch',
  'tax_group_net_mismatch',
  'tax_group_empty',
  'item_count_mismatch',
  'savings_mismatch',
];

const WARNING_PLACES: Partial<Record<ScanWarning['code'], WarningPlace>> = {
  currency_differs: 'currency',
  currency_unknown: 'currency',
  tax_included_unknown: 'tax',
  tax_groups_mismatch: 'tax',
  tax_rate_mismatch: 'tax',
  tax_group_net_mismatch: 'tax',
  tax_group_empty: 'tax',
  total_mismatch: 'total',
  total_missing: 'total',
  total_excludes_tax: 'total',
  item_count_mismatch: 'total',
  savings_mismatch: 'total',
};

export function warningPlace(w: ScanWarning): WarningPlace {
  if (w.code === 'amount_invalid') return w.field ?? 'general';
  return WARNING_PLACES[w.code] ?? 'general';
}
