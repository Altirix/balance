import {
  ReceiptError,
  checkReceiptTotal,
  normalizeTaxCode,
  normalizeTaxRate,
  receiptDraftFromScan,
  type ReceiptDraft,
  type ReceiptScanInput,
  nameProblem,
  type ExpenseFields,
  newPayersDraft,
  optionalMinor,
  parseAmountText,
} from '@balance/core';
import { type ItemPosition } from '@balance/receipt-reader';
import {
  MAX_ITEM_LABEL_LENGTH,
  categoryById,
  newId,
  type ScanDraft,
  type ScanWarning,
  type ServiceSplit,
} from '@balance/schema';
import { t } from '../../i18n';
import { amountToInputText } from '../../components/money';
import { defaultServiceSplit } from '../expenses/split';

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

/** The receipt as read, and the expense fields of the form it becomes (as on Add expense). */
export interface ReviewState extends ExpenseFields {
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
  categoryTouched: boolean;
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

type ScanItem = ReceiptScanInput['items'][number];
type ScanGroup = NonNullable<ReceiptScanInput['tax_groups']>[number];

/** A line as core reads it, or null while its price, name, quantity or coupon does not read. */
function itemOf(line: ReviewLine, codes: ReadonlySet<string>, currency: string): ScanItem | null {
  const price = parseAmountText(line.price, currency);
  const name = line.name.trim();
  const q = line.quantity.trim();
  if (!price.ok || (name !== '' && nameProblem(name, MAX_ITEM_LABEL_LENGTH) !== null)) return null;
  if (q !== '' && !/^[1-9]\d{0,3}$/.test(q)) return null;
  // A coupon may take its line down to 0, not below.
  const coupon = line.kind === 'item' ? optionalMinor(line.coupon, currency) : 0;
  if (coupon === null || coupon > price.amount) return null;
  const code = line.kind === 'item' && codes.has(line.taxCode) ? line.taxCode : null;
  return {
    name: line.name,
    quantity: q === '' ? null : Number(q),
    line_minor: line.kind === 'discount' ? -price.amount : price.amount,
    ...(coupon > 0 ? { coupon_minor: coupon } : {}),
    ...(code === null ? {} : { tax_code: code }),
  };
}

/** A tax row as core reads it, or null while its code is empty or taken, or it has no amount. */
function groupOf(g: ReviewTaxGroup, seen: Set<string>, currency: string): ScanGroup | null {
  const code = normalizeTaxCode(g.code);
  if (code === null || seen.has(code)) return null;
  seen.add(code);
  const hasRate = g.rate.trim() !== '';
  const rate = hasRate ? normalizeTaxRate(g.rate) : null;
  const hasTax = g.tax.trim() !== '';
  const tax = hasTax ? optionalMinor(g.tax, currency) : null;
  if ((hasRate && rate === null) || (hasTax && tax === null) || (!hasRate && !hasTax)) return null;
  return { code, ...(rate === null ? {} : { rate }), ...(tax === null ? {} : { tax_minor: tax }) };
}

/** Core's scan input of the review, or null while a field does not read. */
function scanInputOf(state: ReviewState): ReceiptScanInput | null {
  const { currency } = state;
  const codes = new Set(state.taxGroups.map((g) => g.code).filter((code) => code !== ''));
  const items = state.lines.map((line) => itemOf(line, codes, currency));
  const seen = new Set<string>();
  const groups = state.taxGroups.map((g) => groupOf(g, seen, currency));
  const tax = optionalMinor(state.tax, currency);
  const service = optionalMinor(state.service, currency);
  const tip = optionalMinor(state.tip, currency);
  const stated = state.total.trim() !== '';
  const total = stated ? optionalMinor(state.total, currency) : null;
  const read = <T>(values: (T | null)[]): values is T[] => values.every((v) => v !== null);
  if (!read(items) || !read(groups) || tax === null || service === null || tip === null)
    return null;
  if (stated && total === null) return null;
  return {
    currency,
    items,
    tax_minor: tax,
    tax_included: state.taxIncluded,
    service_minor: service,
    tip_minor: tip,
    discount_minor: 0,
    total_minor: total,
    ...(groups.length === 0 ? {} : { tax_groups: groups }),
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

/**
 * Core's receipt draft of the review, and its check against the printed total; money maths is
 * core's. `input`, `draft`, `check` and `computed` are null while a field does not read;
 * `structure` is why core refuses the draft. The expense fields are checked by the expense form.
 */
export function evaluateReview(state: ReviewState) {
  const input = scanInputOf(state);
  const { draft, check, structure } = coreDraftOf(input, state);
  return { input, draft, structure, check, computed: check === null ? null : check.computed };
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
