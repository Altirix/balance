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
  type ItemPosition,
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
  type ServiceSplit,
} from '@balance/schema';
import { nameProblem } from '../../group/name-check';
import { t } from '../../i18n';
import { amountToInputText } from '../expenses/format';
import { parseAmountText, type AmountError } from '../expenses/money-input';
import {
  evaluatePayers,
  newPayersDraft,
  type PayersDraft,
  type PayersEvaluation,
} from '../expenses/payers-draft';
import { defaultServiceSplit, serviceSplitProblem } from '../expenses/service-split';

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

/** A photo of a stitched receipt that could not be read: its number in the list and why. */
interface ReviewUnreadable {
  /** 1-based number of the photo, as the list shows it. */
  photo: number;
  /** The kind of the failure (`failure.ts`), for its title. */
  reason: string;
}

/**
 * What a stitch of several photos tells the review (04 Algorithms 3.10): how many photos, the
 * photos that failed, and the plain English messages of the merge. Text and numbers only, so
 * the draft store can keep it. Never the photos.
 */
export interface ReviewMerge {
  photos: number;
  unreadable: ReviewUnreadable[];
  messages: string[];
  /** Set when the parts were not photos but a PDF or one long screenshot (02 Architecture 13.6). */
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
  /** Where each draft item was read, by item index (02 Architecture 13.5). */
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
   * Where the line was read (02 Architecture 13.5): the photo of the list (0-based) and the box
   * of the whole printed item on its processed picture, normalised. Absent for a line typed by
   * hand or read only by the server with no device reading to map it to. An edit of the text or
   * the price keeps it. In memory only: a kept draft drops it.
   */
  position?: ItemPosition;
  /**
   * Index of the scan item this line came from, so a second reading can give it its compare row.
   * -1 for the discount line of the scan. Absent for a line added by hand.
   */
  scanIndex?: number;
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
  /** How the service charge is split (04 Algorithms 3.16). In proportion by default. */
  serviceSplit: ServiceSplit;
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
  /** Reader messages of a single photo (derived total, repaired tax code). Empty for none. */
  readerNotes: string[];
  /** Set when the lines came from several photos of one receipt. Null otherwise. */
  merge: ReviewMerge | null;
  /** Photos the server read for this draft. 0 when the draft did not come from the server. */
  serverPhotos: number;
  /**
   * "Keep the photos with the expense": the processed strips of the device reading are kept with the
   * expense (02 Architecture 9.6). On by default; it only applies when such strips exist.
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

/** The text fields of a review line for one scan item. */
export function scanLineFields(
  item: ScanDraft['items'][number],
  currency: string,
): Pick<ReviewLine, 'name' | 'quantity' | 'price' | 'coupon' | 'taxCode'> {
  return {
    name: item.name,
    quantity: item.quantity > 1 ? String(item.quantity) : '',
    price: amountText(item.line_minor, currency),
    coupon: amountText(item.coupon_minor, currency),
    taxCode: item.tax_code ?? '',
  };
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
    readerNotes: [...(device?.readerNotes ?? [])],
    merge: device?.merge ?? null,
  };
  for (const [i, item] of draft.items.entries()) {
    state = newLine(state);
    const line = state.lines[state.lines.length - 1] as ReviewLine;
    const own = warnings.flatMap((w) =>
      w.index === i && (LINE_WARNINGS as readonly string[]).includes(w.code)
        ? [w.code as LineWarningCode]
        : [],
    );
    Object.assign(line, scanLineFields(item, currency));
    line.warnings = device?.checkItems.includes(i) ? [...own, 'item_check'] : own;
    line.scanIndex = i;
    const position = device?.positions?.[i] ?? null;
    if (position !== null) line.position = position;
  }
  if (draft.discount_minor > 0) {
    state = newLine(state, 'discount');
    const line = state.lines[state.lines.length - 1] as ReviewLine;
    line.name = t.scan.review.discountName;
    line.price = amountToInputText(draft.discount_minor, currency);
    line.scanIndex = -1;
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

/** Cleans typed tax code text: upper-case letters and digits, at most 4. */
function cleanTaxCodeText(text: string): string {
  return text
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
}

/** The codes of the tax table, in table order, without blanks and copies. */
export function taxCodesOf(state: ReviewState): string[] {
  const out: string[] = [];
  for (const g of state.taxGroups) {
    if (g.code !== '' && !out.includes(g.code)) out.push(g.code);
  }
  return out;
}

/**
 * The next code when a person taps the chip of a line: none, then each code of the table, then
 * none again. A line with a code that the table lacks goes to the first code.
 */
export function nextTaxCode(state: ReviewState, current: string): string {
  const codes = taxCodesOf(state);
  if (codes.length === 0) return '';
  if (current === '') return codes[0] as string;
  const at = codes.indexOf(current);
  if (at < 0) return codes[0] as string;
  return at + 1 < codes.length ? (codes[at + 1] as string) : '';
}

/** True while one more tax row fits. */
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

/**
 * Edits one tax row. A new code renames the code on the lines that had the old one, so the
 * lines stay in their group.
 */
export function editTaxGroup(
  state: ReviewState,
  key: string,
  change: Partial<Pick<ReviewTaxGroup, 'code' | 'rate' | 'tax'>>,
): ReviewState {
  const old = state.taxGroups.find((g) => g.key === key);
  if (old === undefined) return state;
  const code = change.code === undefined ? old.code : cleanTaxCodeText(change.code);
  const taxGroups = state.taxGroups.map((g) => (g.key === key ? { ...g, ...change, code } : g));
  const renamed = old.code !== '' && code !== old.code;
  return {
    ...state,
    taxGroups,
    lines: renamed
      ? state.lines.map((l) => (l.taxCode === old.code ? { ...l, taxCode: code } : l))
      : state.lines,
  };
}

/** Removes a tax row. Lines with its code lose the code. */
export function deleteTaxGroup(state: ReviewState, key: string): ReviewState {
  const old = state.taxGroups.find((g) => g.key === key);
  if (old === undefined) return state;
  const taxGroups = state.taxGroups.filter((g) => g.key !== key);
  const stays = old.code !== '' && taxGroups.some((g) => g.code === old.code);
  return {
    ...state,
    taxGroups,
    lines:
      old.code === '' || stays
        ? state.lines
        : state.lines.map((l) => (l.taxCode === old.code ? { ...l, taxCode: '' } : l)),
  };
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
  lineIssues: Record<
    string,
    { name?: true; price?: FieldIssue; quantity?: true; coupon?: FieldIssue | true }
  >;
  /** Problems of the tax rows, by row key. `code`: empty or used twice. `rate`: not a percent. */
  groupIssues: Record<string, { code?: true; rate?: true; tax?: FieldIssue }>;
  fieldIssues: Partial<Record<'tax' | 'service' | 'tip' | 'total', FieldIssue>>;
  /** The scan input for core, or null while a field has a problem. */
  input: ReceiptScanInput | null;
  draft: ReceiptDraft | null;
  /** Why core refuses the draft (no lines, too many lines, a bad amount), or null. */
  structure: ReceiptErrorCode | null;
  check: ReceiptTotalCheck | null;
  /** Lines plus tax, service, tip, minus discount. Null while the draft cannot be made. */
  computed: number | null;
  /**
   * Tax and count checks of the lines now (04 section 3.11), as scan warnings with the tax
   * code. Empty when all agree or there is nothing to check.
   */
  taxWarnings: ScanWarning[];
  /** The parts of the total, for the totals block. Null while the draft cannot be made. */
  totals: ReviewTotals | null;
  titleError: 'title' | 'titleLong' | 'titleChars' | null;
  dateError: boolean;
  payerError: boolean;
  /** The fee goes to one member who is not in the group any more. */
  serviceSplitError: boolean;
  payers: PayersEvaluation | null;
  /** True when the receipt can be saved (a rate for a foreign currency is checked by the screen). */
  ready: boolean;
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

function parseOptional(text: string, currency: string) {
  return parseAmountText(text, currency, { allowZero: true, emptyIsZero: true });
}

/**
 * The tax and count checks of core (`scanTaxWarnings`) on the lines as they are now. The line
 * warning `tax_code_unknown` is left out: the chip of a line only offers codes of the table.
 */
function liveTaxWarnings(
  input: ReceiptScanInput,
  draft: ReceiptDraft,
  groups: readonly { code: string; rate?: string; net_minor?: number; tax_minor?: number }[],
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

/** The parts of a draft for the totals block. */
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

type LineIssue = ReviewEvaluation['lineIssues'][string];
type GroupIssue = ReviewEvaluation['groupIssues'][string];
type ScanItem = ReceiptScanInput['items'][number];
type ScanGroup = { code: string; rate?: string; net_minor?: number; tax_minor?: number };
type Parsed = ReturnType<typeof parseOptional>;

const issueOf = (parsed: Parsed & { ok: false }): FieldIssue => ({
  error: parsed.error,
  digits: parsed.digits,
});

/** The coupon of an item line: its amount, or why it is not valid (no more than the price). */
function couponOf(
  line: ReviewLine,
  price: ReturnType<typeof parseAmountText>,
  currency: string,
): { amount: number; issue?: FieldIssue | true } {
  if (line.kind !== 'item' || line.coupon.trim() === '') return { amount: 0 };
  const parsed = parseOptional(line.coupon, currency);
  if (!parsed.ok) return { amount: 0, issue: issueOf(parsed) };
  if (price.ok && parsed.amount > price.amount) return { amount: 0, issue: true };
  return { amount: parsed.amount };
}

/** One line: its problems, and the item for core when its price is valid. */
function checkLine(
  line: ReviewLine,
  codes: ReadonlySet<string>,
  currency: string,
): { issue: LineIssue; item: ScanItem | null } {
  const issue: LineIssue = {};
  const price = parseAmountText(line.price, currency);
  if (!price.ok) issue.price = issueOf(price);
  const name = line.name.trim();
  if (name !== '' && nameProblem(name, MAX_ITEM_LABEL_LENGTH) !== null) issue.name = true;
  const q = line.quantity.trim();
  if (q !== '' && !/^[1-9]\d{0,3}$/.test(q)) issue.quantity = true;
  const coupon = couponOf(line, price, currency);
  if (coupon.issue !== undefined) issue.coupon = coupon.issue;
  if (!price.ok) return { issue, item: null };
  const code = line.kind === 'item' && codes.has(line.taxCode) ? line.taxCode : null;
  return {
    issue,
    item: {
      name: line.name,
      quantity: q === '' || issue.quantity ? null : Number(q),
      line_minor: line.kind === 'discount' ? -price.amount : price.amount,
      ...(coupon.amount > 0 ? { coupon_minor: coupon.amount } : {}),
      ...(code === null ? {} : { tax_code: code }),
    },
  };
}

/** Every line: the problems by line key, and the items for core. */
function checkLines(state: ReviewState) {
  const codes = new Set(taxCodesOf(state));
  const lineIssues: ReviewEvaluation['lineIssues'] = {};
  const items: ScanItem[] = [];
  for (const line of state.lines) {
    const { issue, item } = checkLine(line, codes, state.currency);
    if (Object.keys(issue).length > 0) lineIssues[line.key] = issue;
    if (item !== null) items.push(item);
  }
  return { lineIssues, items };
}

/** The tax of a group row: its amount, none, or why it is not valid. */
function groupTaxOf(
  g: ReviewTaxGroup,
  rate: string | null,
  rateIssue: boolean,
  currency: string,
): { tax: number | null; issue?: FieldIssue } {
  if (g.tax.trim() === '') {
    // Without a rate the tax is needed.
    return rate === null && !rateIssue
      ? { tax: null, issue: { error: 'empty', digits: 0 } }
      : { tax: null };
  }
  const parsed = parseOptional(g.tax, currency);
  return parsed.ok ? { tax: parsed.amount } : { tax: null, issue: issueOf(parsed) };
}

/** One tax row: its problems, and the group for core when it has none. Marks its code as seen. */
function checkGroup(
  g: ReviewTaxGroup,
  seen: Set<string>,
  currency: string,
): { issue: GroupIssue; group: ScanGroup | null } {
  const issue: GroupIssue = {};
  const code = normalizeTaxCode(g.code);
  if (code === null || seen.has(code)) issue.code = true;
  else seen.add(code);
  const rateText = g.rate.trim();
  const rate = rateText === '' ? null : normalizeTaxRate(g.rate);
  if (rateText !== '' && rate === null) issue.rate = true;
  const tax = groupTaxOf(g, rate, issue.rate === true, currency);
  if (tax.issue !== undefined) issue.tax = tax.issue;
  if (Object.keys(issue).length > 0 || code === null) return { issue, group: null };
  return {
    issue,
    group: {
      code,
      ...(rate === null ? {} : { rate }),
      ...(g.printedNet === null ? {} : { net_minor: g.printedNet }),
      ...(tax.tax === null ? {} : { tax_minor: tax.tax }),
    },
  };
}

/** Every tax row: the problems by row key, and the groups for core. A code may be used once. */
function checkGroups(state: ReviewState) {
  const groupIssues: ReviewEvaluation['groupIssues'] = {};
  const groups: ScanGroup[] = [];
  const seen = new Set<string>();
  for (const g of state.taxGroups) {
    const { issue, group } = checkGroup(g, seen, state.currency);
    if (Object.keys(issue).length > 0) groupIssues[g.key] = issue;
    if (group !== null) groups.push(group);
  }
  return { groupIssues, groups };
}

/** Tax, service, tip (0 when empty or not valid) and the printed total (null when empty). */
function checkFields(state: ReviewState) {
  const fieldIssues: ReviewEvaluation['fieldIssues'] = {};
  const side = (field: 'tax' | 'service' | 'tip'): number => {
    const parsed = parseOptional(state[field], state.currency);
    if (parsed.ok) return parsed.amount;
    fieldIssues[field] = issueOf(parsed);
    return 0;
  };
  const tax = side('tax');
  const service = side('service');
  const tip = side('tip');
  let total: number | null = null;
  if (state.total.trim() !== '') {
    const parsed = parseOptional(state.total, state.currency);
    if (parsed.ok) total = parsed.amount;
    else fieldIssues.total = issueOf(parsed);
  }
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
          // The printed net is only for the check below: with it core would tell codes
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

function titleErrorOf(text: string): ReviewEvaluation['titleError'] {
  const title = text.trim();
  if (title === '') return 'title';
  if ([...title].length > MAX_TITLE_LENGTH) return 'titleLong';
  return nameProblem(title, MAX_TITLE_LENGTH) === 'chars' ? 'titleChars' : null;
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

/** Checks every field of the review. Money maths is core's (`receiptDraftFromScan`). */
export function evaluateReview(state: ReviewState, ctx: ReviewContext): ReviewEvaluation {
  const { lineIssues, items } = checkLines(state);
  const { groupIssues, groups } = checkGroups(state);
  const fields = checkFields(state);
  const amountsOk =
    Object.keys(lineIssues).length === 0 &&
    Object.keys(groupIssues).length === 0 &&
    Object.keys(fields.fieldIssues).length === 0;
  const input = amountsOk ? scanInputOf(state, items, groups, fields) : null;
  const { draft, check, structure } = coreDraftOf(input, state);
  const computed = check === null ? null : check.computed;
  const taxWarnings =
    input === null || draft === null ? [] : liveTaxWarnings(input, draft, groups, fields.tax);
  const totals = draft === null || check === null ? null : totalsOf(draft, check.computed);
  const expense = expenseChecks(state, ctx, fields.service, computed);
  const ready =
    draft !== null &&
    check !== null &&
    check.kind !== 'mismatch' &&
    check.computed > 0 &&
    expense.titleError === null &&
    !expense.dateError &&
    !expense.payerError &&
    !expense.serviceSplitError &&
    (expense.payers?.valid ?? true);
  return {
    lineIssues,
    groupIssues,
    fieldIssues: fields.fieldIssues,
    taxWarnings,
    totals,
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
  const next = newLine(state, added.price < 0 ? 'discount' : 'item');
  const line = next.lines[next.lines.length - 1] as ReviewLine;
  line.name = added.name;
  line.price = amountToInputText(Math.abs(added.price), state.currency);
  return next;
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

/** Which place shows a receipt level warning. */
export function warningPlace(w: ScanWarning): WarningPlace {
  switch (w.code) {
    case 'currency_differs':
    case 'currency_unknown':
      return 'currency';
    case 'tax_included_unknown':
    case 'tax_groups_mismatch':
    case 'tax_rate_mismatch':
    case 'tax_group_net_mismatch':
    case 'tax_group_empty':
      return 'tax';
    case 'total_mismatch':
    case 'total_missing':
    case 'total_excludes_tax':
    case 'item_count_mismatch':
    case 'savings_mismatch':
      return 'total';
    case 'amount_invalid':
      return w.field === undefined ? 'general' : w.field === 'tax' ? 'tax' : w.field;
    default:
      return 'general';
  }
}
