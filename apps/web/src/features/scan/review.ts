import {
  ReceiptError,
  checkReceiptTotal,
  normalizeTaxCode,
  normalizeTaxRate,
  receiptDraftFromScan,
  resolveReceiptTotal,
  scanTaxWarnings,
  type ReceiptDraft,
  type ReceiptMismatchResolution,
  type ReceiptScanInput,
  type ItemPosition,
} from '@balance/core';
import {
  MAX_ITEM_LABEL_LENGTH,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_TAX_GROUPS,
  categoryById,
  IsoDate,
  newId,
  type ScanDraft,
  type ScanWarning,
  type ServiceSplit,
} from '@balance/schema';
import { nameProblem } from '../../group/name-check';
import { titleErrorOf } from '../expenses/expense-draft';
import { t } from '../../i18n';
import { amountToInputText } from '../expenses/format';
import { parseAmountText, type AmountError } from '../expenses/money-input';
import { evaluatePayers, newPayersDraft, type PayersDraft } from '../expenses/payers-draft';
import { defaultServiceSplit, serviceSplitProblem } from '../expenses/service-split';

/** A line is an item, or a discount line (a coupon). A discount is typed as a positive amount. */
export type LineKind = 'item' | 'discount';

/** Warnings of the scan that belong to one line. They go away when that field is edited. */
export const LINE_WARNINGS = [
  'item_price_invalid',
  'item_name_missing',
  'quantity_not_whole',
  /** The price is far above the other lines. Check it against the receipt. */
  'item_amount_outlier',
  /** On-device reader: this line was read with low confidence. Check it against the receipt. */
  'item_check',
  /** The tax code of this line is not in the tax table, or the reader told it from the table. */
  'tax_code_unknown',
  'tax_code_inferred',
] as const;
export type LineWarningCode = (typeof LINE_WARNINGS)[number];

/** Which path made the draft: the reader on the device, the server, or typing by hand. */
export type ReviewSource = 'device' | 'server' | 'hand';

/** Parser warnings of the on-device reader that are not item or field warnings. */
export const REVIEW_NOTES = [
  'low_confidence',
  'line_unparsed',
  'amount_corrected',
  'subtotal_mismatch',
  'input_truncated',
] as const;
export type ReviewNote = (typeof REVIEW_NOTES)[number];

/**
 * What a stitch of several photos tells the review: how many photos, the photos that failed (by
 * 1-based number, with the kind of failure of `failure.ts`), and the plain English messages of
 * the merge. Text and numbers only, so the draft store can keep it. Never the photos.
 */
export interface ReviewMerge {
  photos: number;
  unreadable: { photo: number; reason: string }[];
  messages: string[];
  /** Set when the parts were not photos but a PDF or one long screenshot. */
  pieces?: ReviewPieces;
}

/**
 * Where the parts of a draft came from when they were not photos. `pictured`: 1-based pages that
 * were pictures and were read like photos. `image`: the PDF held one long picture of the receipt.
 */
export type ReviewPieces =
  | { kind: 'pdf'; pages: number; pictured: readonly number[]; image: boolean }
  | { kind: 'screenshot'; strips: number };

/** Extra facts of an on-device draft. */
export interface DeviceReviewExtras {
  checkItems: readonly number[];
  checkLines: readonly string[];
  notes: readonly ReviewNote[];
  suggestServer: boolean;
  /** Reader messages for the whole receipt (single photo). */
  readerNotes?: readonly string[];
  /** Set when several photos were stitched. */
  merge?: ReviewMerge | null;
  /** Where each draft item was read, by item index. */
  positions?: readonly (ItemPosition | null)[];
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
  /**
   * Id of the compare row this line came from, while the two readings are compared in memory.
   * Never saved with the expense.
   */
  rowId?: string;
  /**
   * Where the line was read: the photo of the list (0-based) and the box of the whole printed
   * item on its processed picture, normalised. Absent for a line typed by hand or read only by
   * the server with no device reading to map it to. An edit of the text or the price keeps it.
   * In memory only: a kept draft drops it.
   */
  position?: ItemPosition;
  /**
   * Index of the scan item this line came from, so a second reading can give it its compare row.
   * -1 for the discount line of the scan. Absent for a line added by hand.
   */
  scanIndex?: number;
}

/** The text fields of a line that the person edits. */
type LineFields = Pick<ReviewLine, 'name' | 'quantity' | 'price' | 'coupon' | 'taxCode'>;

/** One row of the tax table of the review: text fields. */
export interface ReviewTaxGroup {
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
  /** The tax table: tax of each code. Empty for a receipt with one tax line. */
  taxGroups: ReviewTaxGroup[];
  /** Counter for the next tax row key. */
  nextGroupKey: number;
  /** Printed number of items, for a check. Null when none was read. */
  printedItemCount: number | null;
  /** Printed savings (coupons and discounts), positive, for a check. Null when none was read. */
  printedSavings: number | null;
  service: string;
  /** How the service charge is split. In proportion by default. */
  serviceSplit: ServiceSplit;
  tip: string;
  /** Total printed on the receipt, or empty when unknown. */
  total: string;
  /** Warnings of the scan that are not about one line. Shown beside their field. */
  warnings: ScanWarning[];
  /** True when the lines came from a scan (the keep photo choice makes sense). */
  scanned: boolean;
  source: ReviewSource;
  /** Text of the receipt lines to check (on-device reader). Plain text only. */
  checkLines: string[];
  notes: ReviewNote[];
  /** True when the app should offer "Try the server instead". */
  suggestServer: boolean;
  /** Reader messages of a single photo (derived total, repaired tax code). Empty for none. */
  readerNotes: string[];
  /** Set when the lines came from several photos of one receipt. Null otherwise. */
  merge: ReviewMerge | null;
  /** Photos the server read for this draft. 0 when the draft did not come from the server. */
  serverPhotos: number;
  /**
   * "Keep the photos with the expense": the processed strips of the device reading are kept with
   * the expense. On by default; it only applies when such strips exist.
   */
  keepPicture: boolean;
  /** "Keep the whole receipt": no crop to the items and totals. Off by default. */
  keepWhole: boolean;
  /** "Keep the original photos too". Off by default. */
  keepOriginals: boolean;
  title: string;
  date: string;
  categoryId: string;
  /** False while the category follows the description (D41); true once chosen by hand. */
  categoryTouched: boolean;
  payerId: string;
  payers: PayersDraft;
}

/** Group values that a new review starts with. */
export interface ReviewDefaults {
  date: string;
  payerId: string;
  currency: string;
}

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
    serviceSplit: defaultServiceSplit(),
    tip: '',
    total: '',
    warnings: [],
    scanned: false,
    source: 'hand',
    checkLines: [],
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

/** Adds a line: blank, or with the given fields. */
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

/** The review for "Enter the items by hand": one empty line, no scan values. */
export function emptyReview(defaults: ReviewDefaults): ReviewState {
  return newLine(baseState(defaults));
}

/** Text of a minor amount for a field, empty for 0 (an absent value). */
function amountText(minor: number | null | undefined, currency: string): string {
  return minor === undefined || minor === null || minor === 0
    ? ''
    : amountToInputText(minor, currency);
}

/** The text fields of a review line for one scan item. */
export function scanLineFields(item: ScanDraft['items'][number], currency: string): LineFields {
  return {
    name: item.name,
    quantity: item.quantity > 1 ? String(item.quantity) : '',
    price: amountText(item.line_minor, currency),
    coupon: amountText(item.coupon_minor, currency),
    taxCode: item.tax_code ?? '',
  };
}

const isLineWarning = (w: ScanWarning): boolean =>
  (LINE_WARNINGS as readonly string[]).includes(w.code);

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
    checkLines: [...(device?.checkLines ?? [])],
    notes: [...(device?.notes ?? [])],
    suggestServer: device?.suggestServer ?? false,
    readerNotes: [...(device?.readerNotes ?? [])],
    merge: device?.merge ?? null,
  };
  for (const [i, item] of draft.items.entries()) {
    const own = warnings
      .filter((w) => w.index === i && isLineWarning(w))
      .map((w) => w.code as LineWarningCode);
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
      name: t.scan.review.discountName,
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
    warnings: warnings.filter((w) => w.index === undefined || !isLineWarning(w)),
  };
}

/** The line warnings that an edit of each field clears. */
const CLEARED_BY: Record<keyof LineFields, readonly LineWarningCode[]> = {
  name: ['item_name_missing', 'item_check'],
  quantity: ['quantity_not_whole'],
  price: ['item_price_invalid', 'item_amount_outlier', 'item_check'],
  coupon: [],
  taxCode: ['tax_code_unknown', 'tax_code_inferred'],
};

/** Change one line. A warning of an edited field goes away. */
export function editLine(
  state: ReviewState,
  key: string,
  change: Partial<LineFields>,
): ReviewState {
  const edited = (Object.keys(change) as (keyof LineFields)[]).filter(
    (field) => change[field] !== undefined,
  );
  const cleared = new Set(edited.flatMap((field) => CLEARED_BY[field]));
  return {
    ...state,
    lines: state.lines.map((l) =>
      l.key === key ? { ...l, ...change, warnings: l.warnings.filter((w) => !cleared.has(w)) } : l,
    ),
  };
}

export function deleteLine(state: ReviewState, key: string): ReviewState {
  return { ...state, lines: state.lines.filter((l) => l.key !== key) };
}

/** The codes of the tax table, in table order, without blanks and copies. */
export function taxCodesOf(state: ReviewState): string[] {
  return [...new Set(state.taxGroups.map((g) => g.code).filter((code) => code !== ''))];
}

/**
 * The next code when a person taps the chip of a line: none, then each code of the table, then
 * none again. A line with a code that the table lacks goes to the first code.
 */
export function nextTaxCode(state: ReviewState, current: string): string {
  const codes = taxCodesOf(state);
  const at = codes.indexOf(current);
  return (at < 0 ? codes[0] : codes[at + 1]) ?? '';
}

export function canAddTaxGroup(state: ReviewState): boolean {
  return state.taxGroups.length < MAX_RECEIPT_TAX_GROUPS;
}

/** Adds an empty tax row. Its code is the first of A, B, C, and so on that is free. */
export function addTaxGroup(state: ReviewState): ReviewState {
  if (!canAddTaxGroup(state)) return state;
  const used = new Set(state.taxGroups.map((g) => g.code));
  const code = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((c) => !used.has(c)) ?? '';
  const group: ReviewTaxGroup = {
    key: `g${state.nextGroupKey}`,
    code,
    rate: '',
    tax: '',
    printedNet: null,
  };
  return { ...state, taxGroups: [...state.taxGroups, group], nextGroupKey: state.nextGroupKey + 1 };
}

/** The state with a new tax table, and the lines that had code `from` moved to code `to`. */
function withTaxGroups(
  state: ReviewState,
  taxGroups: ReviewTaxGroup[],
  from: string,
  to: string,
): ReviewState {
  const recode = from !== '' && from !== to;
  return {
    ...state,
    taxGroups,
    lines: recode
      ? state.lines.map((l) => (l.taxCode === from ? { ...l, taxCode: to } : l))
      : state.lines,
  };
}

/**
 * Edits one tax row. A new code renames the code on the lines that had the old one, so the
 * lines stay in their group. Typed code text is cleaned: upper-case letters and digits, at most 4.
 */
export function editTaxGroup(
  state: ReviewState,
  key: string,
  change: Partial<Pick<ReviewTaxGroup, 'code' | 'rate' | 'tax'>>,
): ReviewState {
  const old = state.taxGroups.find((g) => g.key === key);
  if (old === undefined) return state;
  const code =
    change.code === undefined
      ? old.code
      : change.code
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 4);
  const taxGroups = state.taxGroups.map((g) => (g.key === key ? { ...g, ...change, code } : g));
  return withTaxGroups(state, taxGroups, old.code, code);
}

/** Removes a tax row. Lines with its code lose the code, unless another row has it. */
export function deleteTaxGroup(state: ReviewState, key: string): ReviewState {
  const old = state.taxGroups.find((g) => g.key === key);
  if (old === undefined) return state;
  const taxGroups = state.taxGroups.filter((g) => g.key !== key);
  const stays = taxGroups.some((g) => g.code === old.code);
  return withTaxGroups(state, taxGroups, old.code, stays ? old.code : '');
}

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
export type ReviewEvaluation = ReturnType<typeof evaluateReview>;

/** Problems of a line, by field. A coupon of more than its price is `true`. */
interface LineIssue {
  name?: true;
  price?: FieldIssue;
  quantity?: true;
  coupon?: FieldIssue | true;
}

/** Problems of a tax row. `code`: empty or used twice. `rate`: not a percent. */
interface GroupIssue {
  code?: true;
  rate?: true;
  tax?: FieldIssue;
}

/** The parts of the receipt that the totals block states. All minor units. */
export interface ReviewTotals {
  /** Sum of the list prices of the items, before coupons. */
  items: number;
  /** Item count: the sum of the quantities. */
  itemCount: number;
  /** Coupons taken off the lines. */
  coupons: number;
  /** Receipt discount. */
  discount: number;
  /** The tax of the receipt, added or included. */
  tax: number;
  taxIncluded: boolean;
  service: number;
  tip: number;
  /** What is paid: the printed total when the checks agree, else the sum of the lines. */
  toPay: number;
  /** Per tax group: code, rate, net of its lines, tax. */
  groups: { code: string; rate: string | null; net: number; tax: number }[];
}

type ScanItem = ReceiptScanInput['items'][number];
type ScanGroup = NonNullable<ScanDraft['tax_groups']>[number];

const issueOf = (failed: FieldIssue): FieldIssue => ({
  error: failed.error,
  digits: failed.digits,
});

/** An amount field that may be empty or 0: its amount (0 when empty), or its problem. */
function optionalAmount(text: string, currency: string): { amount: number; issue?: FieldIssue } {
  const parsed = parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
  return parsed.ok ? { amount: parsed.amount } : { amount: 0, issue: issueOf(parsed) };
}

/**
 * The tax and count checks of core (`scanTaxWarnings`) on the lines as they are now. The line
 * warning `tax_code_unknown` is left out: the chip of a line only offers codes of the table.
 */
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

/** One line: its problems, and the item for core when its price is valid. */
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
    // A coupon takes no more than the price of its line.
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

/** One tax row: its problems, and the group for core when it has none. Marks its code as seen. */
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
    // Without a rate the tax is needed.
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

/** Checks each row: the problems by row key, and the valid values for core. */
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

/** Tax, service, tip (0 when empty or not valid) and the printed total (null when empty). */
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

/** The scan input for core from valid fields. */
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

/** Core's draft and total check, or why core refuses the lines. */
function coreDraftOf(input: ReceiptScanInput | null, state: ReviewState) {
  if (input === null) return { draft: null, check: null, structure: null };
  try {
    const draft = reviewDraft(input, state);
    return { draft, check: checkReceiptTotal(draft), structure: null };
  } catch (error) {
    if (!(error instanceof ReceiptError)) throw error;
    return { draft: null, check: null, structure: error.code };
  }
}

/** The expense fields: title, date, payer or payers, and who takes a service charge. */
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
 * Checks every field of the review. Money maths is core's (`receiptDraftFromScan`).
 * - `input`, `draft`, `check`, `computed`, `totals`: null while a field has a problem.
 * - `structure`: why core refuses the draft (no lines, too many lines, a bad amount), or null.
 * - `taxWarnings`: core's tax and count checks of the lines now, as scan warnings.
 * - `serviceSplitError`: the fee goes to one member who is not in the group any more.
 * - `ready`: the receipt can be saved (a rate for a foreign currency is checked by the screen).
 */
export function evaluateReview(state: ReviewState, ctx: ReviewContext) {
  const codes = new Set(taxCodesOf(state));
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

/**
 * The receipt draft of a review: core reads the lines and totals (`receiptDraftFromScan`), and the
 * member's choice for the service charge goes with it. Every item gets a new ID. Throws ReceiptError.
 */
export function reviewDraft(
  input: ReceiptScanInput,
  state: Pick<ReviewState, 'serviceSplit'>,
): ReceiptDraft {
  return {
    ...receiptDraftFromScan(input, { newItemId: newId }),
    service_split: state.serviceSplit,
  };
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
  return newLine(state, added.price < 0 ? 'discount' : 'item', {
    name: added.name,
    price: amountToInputText(Math.abs(added.price), state.currency),
  });
}

/** Warnings of the scan for one place on the screen, in a fixed text each. */
export type WarningPlace =
  'general' | 'currency' | 'tax' | 'service' | 'tip' | 'discount' | 'total';

/**
 * Codes of the tax checks that the review runs again on every edit (`ReviewEvaluation.taxWarnings`).
 * The copy that came with the scan is out of date after an edit, so it is not shown.
 */
export const LIVE_TAX_WARNINGS: readonly ScanWarning['code'][] = [
  'tax_groups_mismatch',
  'tax_rate_mismatch',
  'tax_group_net_mismatch',
  'tax_group_empty',
  'item_count_mismatch',
  'savings_mismatch',
];

/** The place of each receipt level warning that is not shown in general. */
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

/** Which place shows a receipt level warning. `amount_invalid` goes beside its field. */
export function warningPlace(w: ScanWarning): WarningPlace {
  if (w.code === 'amount_invalid') return w.field ?? 'general';
  return WARNING_PLACES[w.code] ?? 'general';
}
