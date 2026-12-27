import { z } from 'zod/mini';
import { ItemId, MemberId, UuidV7 } from './ids';
import {
  ISO_DATE_LENGTH,
  MAX_RECEIPT_PICTURES,
  MAX_RECEIPT_PICTURE_TOP,
  RECEIPT_BOX_SCALE,
  MAX_EXPENSE_ITEM_ROWS,
  MAX_ITEM_QUANTITY,
  MAX_MEMBERS_PER_GROUP,
  MAX_NOTE_LENGTH,
  MAX_RATE_LENGTH,
  MAX_RECEIPT_ITEMS,
  MAX_RECEIPT_FEES,
  MAX_RECEIPT_TAX_GROUPS,
  MAX_TAX_CODE_LENGTH,
  MAX_TAX_RATE_LENGTH,
  MAX_TIMESTAMP_LENGTH,
  MAX_TIME_ZONE_LENGTH,
  MAX_YEAR,
  MIN_YEAR,
  SHA256_HEX_LENGTH,
  MAX_ITEM_LABEL_LENGTH,
} from './limits';
import { hasForbiddenChars, isWellFormedText, normalizeLabel, normalizeNote } from './text';

/*
 * Rule for every schema in this package (M1 security review, F1): a length or size bound with
 * `abort: true` comes first, so no later pattern, refinement, or transform sees oversized input.
 * In Zod 4 a failed check without `abort` does not stop the checks after it.
 * Error messages are fixed texts: they never contain the input value.
 */

/** Largest absolute money value in minor units (04 Algorithms section 1.3). */
export const MAX_MINOR_AMOUNT = 9_999_999_999_999;

/** ISO 4217 currency code: three upper-case letters. Membership in the exponent table is checked in core. */
export const CurrencyCode = z
  .string()
  .check(z.length(3, { abort: true }), z.regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 code'));
export type CurrencyCode = z.infer<typeof CurrencyCode>;

/** Signed integer money value in minor units, within the core range limit (D09, I11). */
export const MinorAmount = z.int().check(z.gte(-MAX_MINOR_AMOUNT), z.lte(MAX_MINOR_AMOUNT));
export type MinorAmount = z.infer<typeof MinorAmount>;

/** Minor-unit amount that is 0 or more. */
export const NonNegativeMinorAmount = MinorAmount.check(z.gte(0));

/** Minor-unit amount that is greater than 0. */
export const PositiveMinorAmount = MinorAmount.check(z.gte(1));

/** True when the text starts with a year from `MIN_YEAR` to `MAX_YEAR` (F6). */
function yearInRange(text: string): boolean {
  const year = Number(text.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR;
}

const YEAR_RANGE_MESSAGE = `Year must be from ${MIN_YEAR} to ${MAX_YEAR}`;

/** Calendar date `YYYY-MM-DD` in the group time zone (G6, D28), years 2000 to 2100. */
export const IsoDate = z
  .string()
  .check(
    z.maxLength(ISO_DATE_LENGTH, { abort: true }),
    z.regex(z.regexes.date, { message: 'Expected a date YYYY-MM-DD', abort: true }),
    z.refine(yearInRange, YEAR_RANGE_MESSAGE),
  );
export type IsoDate = z.infer<typeof IsoDate>;

/** UTC timestamp in ISO 8601 form with a `Z` suffix, years 2000 to 2100. */
export const Timestamp = z
  .string()
  .check(
    z.maxLength(MAX_TIMESTAMP_LENGTH, { abort: true }),
    z.regex(z.regexes.datetime({}), { message: 'Expected an ISO UTC timestamp', abort: true }),
    z.refine(yearInRange, YEAR_RANGE_MESSAGE),
  );
export type Timestamp = z.infer<typeof Timestamp>;

/** Time zones this runtime is known to accept. Holds only valid names, so its size is bounded. */
const knownTimeZones = new Set<string>(['UTC']);

/**
 * True when this runtime's `Intl` accepts the IANA time zone name (D28, F4). The result can
 * differ between runtimes: an old browser may not know a zone that is new in tzdata.
 */
export function isKnownTimeZone(timeZone: string): boolean {
  if (knownTimeZones.has(timeZone)) return true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    return false;
  }
  knownTimeZones.add(timeZone);
  return true;
}

/**
 * IANA time zone name (D28): checked by shape, then by `Intl.DateTimeFormat` (F4).
 * A name that `Intl` rejects would make every member's date helpers throw.
 */
export const TimeZone = z.string().check(
  z.maxLength(MAX_TIME_ZONE_LENGTH, { abort: true }),
  z.regex(/^(?:UTC|[A-Za-z][A-Za-z_-]*(?:\/[A-Za-z0-9_+-]+)+)$/, {
    message: 'Expected an IANA time zone',
    abort: true,
  }),
  z.refine(isKnownTimeZone, 'Unknown time zone'),
);
export type TimeZone = z.infer<typeof TimeZone>;

/** Largest number of significant digits in a rate (04 Algorithms section 4.2). */
export const MAX_RATE_SIGNIFICANT_DIGITS = 10;

/**
 * Counts significant digits of a plain decimal string. Trailing fraction zeros do not count.
 * Linear: plain index loops, no pattern (F1: `/0+$/` was quadratic).
 */
function significantDigits(decimal: string): number {
  const dot = decimal.indexOf('.');
  const intPart = dot === -1 ? decimal : decimal.slice(0, dot);
  let fracEnd = dot === -1 ? 0 : decimal.length - dot - 1;
  const frac = dot === -1 ? '' : decimal.slice(dot + 1);
  while (fracEnd > 0 && frac.charCodeAt(fracEnd - 1) === 0x30) fracEnd--;
  const digits = intPart + frac.slice(0, fracEnd);
  let start = 0;
  while (start < digits.length && digits.charCodeAt(start) === 0x30) start++;
  return digits.length - start;
}

/**
 * Exchange rate as a plain positive decimal string, never a float (D09, D11).
 * Base units for 1 original unit. At most 10 significant digits.
 * The length check aborts, so the pattern and refinements see at most 32 characters (F1).
 */
export const Rate = z.string().check(
  z.maxLength(MAX_RATE_LENGTH, { abort: true }),
  z.regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/, {
    message: 'Expected a plain decimal string',
    abort: true,
  }),
  z.refine((s) => /[1-9]/.test(s), 'Rate must be greater than 0'),
  z.refine(
    (s) => significantDigits(s) <= MAX_RATE_SIGNIFICANT_DIGITS,
    `Rate has more than ${MAX_RATE_SIGNIFICANT_DIGITS} significant digits`,
  ),
);
export type Rate = z.infer<typeof Rate>;

/** Source of an expense rate, as named in the `expenses.rate_source` column. */
export const RateSource = z.enum(['provider', 'manual', 'provisional']);
export type RateSource = z.infer<typeof RateSource>;

/**
 * One-line display text of 1 to `max` characters (F6, F8). Checks, in order: raw length (aborts);
 * well-formed UTF-16 (aborts); then normalised to NFC with white space collapsed and trimmed;
 * then length again and no control, format, or invisible characters (see `hasForbiddenChars`).
 */
export function label(max: number) {
  return z.string().check(
    z.maxLength(max, { abort: true }),
    z.refine(isWellFormedText, { message: 'Malformed text', abort: true }),
    z.overwrite(normalizeLabel),
    z.minLength(1),
    z.maxLength(max),
    z.refine((t) => !hasForbiddenChars(t, false), 'Control or invisible characters'),
  );
}

/**
 * Free text of up to 2000 characters (F6, F8). Line feeds are allowed. Normalised to NFC and
 * trimmed; control, format, and invisible characters are refused.
 */
const FreeText = z.string().check(
  z.maxLength(MAX_NOTE_LENGTH, { abort: true }),
  z.refine(isWellFormedText, { message: 'Malformed text', abort: true }),
  z.overwrite(normalizeNote),
  z.refine((t) => !hasForbiddenChars(t, true), 'Control or invisible characters'),
);

/** Free text note. Null when empty. */
export const Note = z.nullable(FreeText);

/** Text of a comment: a note that is never empty. */
export const CommentText = FreeText.check(z.minLength(1));

/** Lower-case hex SHA-256 digest. */
export const Sha256Hex = z
  .string()
  .check(
    z.length(SHA256_HEX_LENGTH, { abort: true }),
    z.regex(/^[0-9a-f]{64}$/, 'Expected a lower-case SHA-256 hex'),
  );

/** Split methods (glossary, F03). */
export const SPLIT_METHODS = ['equal', 'exact', 'percent', 'weight', 'item'] as const;
/** Split method enum schema. */
export const SplitMethod = z.enum(SPLIT_METHODS);
export type SplitMethod = z.infer<typeof SplitMethod>;

/** 100% in basis points (04 Algorithms section 2.2). */
export const BASIS_POINTS_TOTAL = 10_000;
/** Largest weight in thousandths (04 Algorithms section 2.2). */
export const MAX_WEIGHT_THOUSANDTHS = 1_000_000_000;

/**
 * Check (trivial cross-field, not a money invariant): no two rows have the same key, such as a
 * member at most once in a list. Sum rules such as I04, I05, I14, I15 stay in packages/core.
 */
export function uniqueBy<T>(key: (row: T) => string) {
  return (rows: readonly T[]): boolean => new Set(rows.map(key)).size === rows.length;
}

const uniqueMembers = uniqueBy((row: { member_id: string }) => row.member_id);

/** List of 1 to `MAX_MEMBERS_PER_GROUP` rows, each member at most once. The size check aborts. */
export function uniqueMemberList<T extends z.ZodMiniType<{ member_id: string }>>(row: T) {
  return z
    .array(row)
    .check(
      z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true }),
      z.minLength(1),
      z.refine(uniqueMembers, 'Duplicate member'),
    );
}

/** Equal split input: the included participants. */
export const EqualSplitInputs = z.strictObject({
  participants: uniqueMemberList(z.strictObject({ member_id: MemberId })),
});

/** Exact split input: one amount in minor units for each participant. */
export const ExactSplitInputs = z.strictObject({
  participants: uniqueMemberList(z.strictObject({ member_id: MemberId, amount: MinorAmount })),
});

/** Percent split input: basis points (1% = 100) for each participant, 0 to 10000 each. */
export const PercentSplitInputs = z.strictObject({
  participants: uniqueMemberList(
    z.strictObject({
      member_id: MemberId,
      basis_points: z.int().check(z.gte(0), z.lte(BASIS_POINTS_TOTAL)),
    }),
  ),
});

/** Weight split input: thousandths (1.5 = 1500) for each participant. */
export const WeightSplitInputs = z.strictObject({
  participants: uniqueMemberList(
    z.strictObject({
      member_id: MemberId,
      thousandths: z.int().check(z.gte(0), z.lte(MAX_WEIGHT_THOUSANDTHS)),
    }),
  ),
});

/** One assignee of a receipt item with an integer assignment weight (default 1). */
export const ItemAssignee = z.strictObject({
  member_id: MemberId,
  weight: z._default(z.int().check(z.gte(1), z.lte(MAX_WEIGHT_THOUSANDTHS)), 1),
});

/**
 * Tax code of a receipt line, as printed after the price: `A`, `Z`, `T`, `TX`. 1 to 4 upper-case
 * letters or digits. Readers turn the printed flag into this form.
 */
export const TaxCode = z
  .string()
  .check(
    z.maxLength(MAX_TAX_CODE_LENGTH, { abort: true }),
    z.regex(/^[A-Z0-9]{1,4}$/, 'Expected a tax code of 1 to 4 letters or digits'),
  );
export type TaxCode = z.infer<typeof TaxCode>;

/** True when a plain decimal percent text is at most 100. */
function percentAtMost100(text: string): boolean {
  const dot = text.indexOf('.');
  const whole = Number(dot === -1 ? text : text.slice(0, dot));
  if (whole < 100) return true;
  return whole === 100 && (dot === -1 || /^0*$/.test(text.slice(dot + 1)));
}

/**
 * Tax rate as a plain decimal percent text, never a float: `20`, `5.5`, `8.875`, `0`. 0 to 100,
 * at most 4 decimals. Core reads it with integer maths (`parseTaxRate`).
 */
export const TaxRatePercent = z.string().check(
  z.maxLength(MAX_TAX_RATE_LENGTH, { abort: true }),
  z.regex(/^(?:0|[1-9][0-9]{0,2})(?:\.[0-9]{1,4})?$/, {
    message: 'Expected a percent such as 20 or 8.875',
    abort: true,
  }),
  z.refine(percentAtMost100, 'Rate must be at most 100'),
);
export type TaxRatePercent = z.infer<typeof TaxRatePercent>;

/**
 * One tax group of a receipt (04 section 3.11): the lines with tax code `code` carry `amount` minor
 * units of tax, as printed in the VAT summary. `amount` is the truth; `rate` is for display and
 * checks only. With `tax_included` the amount is inside the line prices; otherwise it is added.
 */
export const ItemTaxGroup = z.strictObject({
  code: TaxCode,
  rate: z.optional(TaxRatePercent),
  amount: NonNegativeMinorAmount,
});
export type ItemTaxGroup = z.infer<typeof ItemTaxGroup>;

/** One edge of a stored receipt box: 0 to `RECEIPT_BOX_SCALE` (ten-thousandths of the picture). */
const BoxEdge = z.int().check(z.gte(0), z.lte(RECEIPT_BOX_SCALE));

/**
 * A box on a kept receipt picture (02 Architecture 13.5), normalised to the picture and stored as
 * whole ten-thousandths: `x0` left, `y0` top, `x1` right, `y1` bottom, each 0 to 10,000. The box
 * has a size: `x0 < x1` and `y0 < y1`. Display only: it never changes money.
 */
export const ReceiptBox = z
  .strictObject({ x0: BoxEdge, y0: BoxEdge, x1: BoxEdge, y1: BoxEdge })
  .check(z.refine((b) => b.x0 < b.x1 && b.y0 < b.y1, 'Expected a box with a size'));
export type ReceiptBox = z.infer<typeof ReceiptBox>;

/**
 * Where a scanned receipt line was read (02 Architecture 13.5): the index of the picture in
 * `receipt_pictures` of the same item split, the box of the whole printed item on it (both rows
 * of a two-row item), and the box of the coupon printed under it, when it has one. Display only.
 */
export const ReceiptLinePosition = z.strictObject({
  picture: z.int().check(z.gte(0), z.lte(MAX_RECEIPT_PICTURES - 1)),
  box: ReceiptBox,
  coupon: z.optional(ReceiptBox),
});
export type ReceiptLinePosition = z.infer<typeof ReceiptLinePosition>;

/**
 * One kept receipt picture (a processed strip of the scan) of an item split, in receipt order:
 * the attachment of the expense that holds it, and where its top sits in the joined view of all
 * strips, in ten-thousandths of the picture width (`RECEIPT_BOX_SCALE` is one width). The
 * attachment may be missing (not uploaded yet, refused, or removed): the app then shows no peek
 * for the lines on it. Display only.
 */
export const ReceiptPicture = z.strictObject({
  attachment_id: UuidV7,
  top: z.int().check(z.gte(0), z.lte(MAX_RECEIPT_PICTURE_TOP)),
});
export type ReceiptPicture = z.infer<typeof ReceiptPicture>;

/**
 * One receipt line for the item split (04 section 3.2). `price` is the line total in minor units
 * (all units of the line, after any line discount). A negative price is a discount line.
 * `quantity` is for display only: weights carry who had how many. The assignee list may
 * be empty while members still assign items: such an expense is an open receipt
 * (I21) and does not count in balances. Sum rules and sign rules are checked in core.
 * `tax_code` (optional) puts the line in the tax group with that code. `coupon` (optional,
 * display only) is a coupon printed under the line and already taken off `price`: the list price
 * is `price + coupon`. Old events have neither field. `position` (optional, display only) says
 * where a scanned line was read on a kept receipt picture; it never changes money. `positions`
 * (optional, display only, at least 2) lists every place of an item printed on several places
 * of the receipt and combined into one line, in receipt order; `position` is the first of them,
 * for apps that show one. Old events have no `positions`.
 */
export const ItemSplitLine = z.strictObject({
  item_id: ItemId,
  price: MinorAmount,
  quantity: z.optional(z.int().check(z.gte(1), z.lte(MAX_ITEM_QUANTITY))),
  tax_code: z.optional(TaxCode),
  coupon: z.optional(PositiveMinorAmount),
  position: z.optional(ReceiptLinePosition),
  positions: z.optional(
    z.array(ReceiptLinePosition).check(z.minLength(2), z.maxLength(MAX_RECEIPT_ITEMS)),
  ),
  assignees: z
    .array(ItemAssignee)
    .check(
      z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true }),
      z.refine(uniqueMembers, 'Duplicate member'),
    ),
});

/** A line position as stored: which kept receipt picture it names. */
interface NamedPicture {
  picture: number;
}

/** Every place of a stored line, in receipt order: `positions`, else `position`, else none. */
export function linePlaces<P extends NamedPicture>(line: {
  position?: P | undefined;
  positions?: readonly P[] | undefined;
}): readonly P[] {
  return line.positions ?? (line.position === undefined ? [] : [line.position]);
}

/**
 * Check (structural cross-field, I24): every line position names a picture of `receipt_pictures`
 * (its index is below the length of the list; no list means no position).
 */
export function positionsNamePictures(inputs: {
  items: readonly {
    position?: NamedPicture | undefined;
    positions?: readonly NamedPicture[] | undefined;
  }[];
  receipt_pictures?: readonly unknown[] | undefined;
}): boolean {
  const count = inputs.receipt_pictures?.length ?? 0;
  const names = (p: NamedPicture | undefined) => p === undefined || p.picture < count;
  return inputs.items.every((l) => names(l.position) && (l.positions ?? []).every(names));
}

/**
 * How the service charge (the fee) of a receipt is split (04 Algorithms 3.16, I26):
 * `proportional` in proportion to the item subtotals, `equal` in equal parts between the members
 * with an item, `member` all of it to one member. Absent means `proportional`.
 */
export const ServiceSplitMode = z.enum(['proportional', 'equal', 'member']);
export type ServiceSplitMode = z.infer<typeof ServiceSplitMode>;

/** The service split of an item split: the mode, and the member who pays for `member`. */
export const ServiceSplit = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('proportional') }),
  z.strictObject({ mode: z.literal('equal') }),
  z.strictObject({ mode: z.literal('member'), member_id: MemberId }),
]);
export type ServiceSplit = z.infer<typeof ServiceSplit>;

/**
 * One named fee of a receipt, such as a delivery fee or a service charge: its amount, split by its
 * own rule like the single service charge (I26). The name is for display only.
 */
export const ItemFee = z.strictObject({
  name: z.optional(label(MAX_ITEM_LABEL_LENGTH)),
  amount: PositiveMinorAmount,
  split: ServiceSplit,
});
export type ItemFee = z.infer<typeof ItemFee>;

/** An item split carries the single `service` (with `service_split`) or `fees`, not both. */
function oneFeeForm(inputs: {
  service?: number | undefined;
  service_split?: unknown;
  fees?: readonly unknown[] | undefined;
}): boolean {
  return inputs.fees === undefined || ((inputs.service ?? 0) === 0 && !inputs.service_split);
}

/**
 * Item split input: receipt lines plus receipt-level discount, tax, service charge, and tip
 * (04 section 3). `service` is optional, so events from before the service field existed stay valid; absent means 0.
 * `service_split` (optional) says how the service is split (I26). Absent: in proportion, as before.
 * `fees` (optional, 1 to `MAX_RECEIPT_FEES`) are named fees, each split by its own rule; a receipt
 * with `fees` has no `service` above 0 and no `service_split`. `tip_split` and `discount_split`
 * (optional) say how the tip and the receipt discount are split, by the same rules as a fee (I26).
 * Absent: in proportion, as before.
 * `tax` is the whole tax of the receipt. `tax_groups` (optional, at most
 * `MAX_RECEIPT_TAX_GROUPS`, each code once) says which part of it belongs to the lines of each tax
 * code. The rest is untyped tax, shared as before. Absent or empty: the receipt folds exactly as
 * before tax groups existed. Cross-field rules are in core. `receipt_pictures` (optional, at most
 * `MAX_RECEIPT_PICTURES`, each attachment once) lists the kept receipt pictures in receipt order;
 * line positions point into it (I24). Display only: money never reads it.
 */
export const ItemSplitInputs = z
  .strictObject({
    items: z
      .array(ItemSplitLine)
      .check(z.maxLength(MAX_RECEIPT_ITEMS, { abort: true }), z.minLength(1)),
    discount: NonNegativeMinorAmount,
    tax: NonNegativeMinorAmount,
    tax_included: z.boolean(),
    tax_groups: z.optional(
      z.array(ItemTaxGroup).check(
        z.maxLength(MAX_RECEIPT_TAX_GROUPS, { abort: true }),
        z.refine(
          uniqueBy((group: { code: string }) => group.code),
          'Duplicate tax code',
        ),
      ),
    ),
    service: z.optional(NonNegativeMinorAmount),
    service_split: z.optional(ServiceSplit),
    fees: z.optional(
      z.array(ItemFee).check(z.maxLength(MAX_RECEIPT_FEES, { abort: true }), z.minLength(1)),
    ),
    tip: NonNegativeMinorAmount,
    tip_split: z.optional(ServiceSplit),
    discount_split: z.optional(ServiceSplit),
    receipt_pictures: z.optional(
      z.array(ReceiptPicture).check(
        z.maxLength(MAX_RECEIPT_PICTURES, { abort: true }),
        z.refine(
          uniqueBy((picture: { attachment_id: string }) => picture.attachment_id),
          'Duplicate receipt picture',
        ),
      ),
    ),
  })
  .check(
    z.refine(positionsNamePictures, {
      message: 'A line position names no receipt picture',
      path: ['items'],
    }),
    z.refine(oneFeeForm, {
      message: 'A receipt has a service charge or named fees, not both',
      path: ['fees'],
    }),
  );

/** Split rule with method-specific inputs, discriminated on `method`. */
export const Split = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('equal'), inputs: EqualSplitInputs }),
  z.strictObject({ method: z.literal('exact'), inputs: ExactSplitInputs }),
  z.strictObject({ method: z.literal('percent'), inputs: PercentSplitInputs }),
  z.strictObject({ method: z.literal('weight'), inputs: WeightSplitInputs }),
  z.strictObject({ method: z.literal('item'), inputs: ItemSplitInputs }),
]);
export type Split = z.infer<typeof Split>;

/** Split rule for a preset: percent or weight only (04 Algorithms section 6.3). */
export const PresetSplit = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('percent'), inputs: PercentSplitInputs }),
  z.strictObject({ method: z.literal('weight'), inputs: WeightSplitInputs }),
]);
export type PresetSplit = z.infer<typeof PresetSplit>;

/** One share line: original and base amounts (data model `shares` table). Sign rule is in core. */
export const Share = z.strictObject({
  member_id: MemberId,
  amount: MinorAmount,
  base_amount: MinorAmount,
});
export type Share = z.infer<typeof Share>;

/** One payer line: original and base amounts (data model `expense_payers` table). */
export const Payer = z.strictObject({
  member_id: MemberId,
  amount: MinorAmount,
  base_amount: MinorAmount,
});
export type Payer = z.infer<typeof Payer>;

/** Kinds of expense item rows (data model `expense_items.kind`). */
export const ItemKind = z.enum(['item', 'discount', 'tax', 'service', 'tip']);
export type ItemKind = z.infer<typeof ItemKind>;

/** The name of a receipt item. */
export const ItemLabel = label(MAX_ITEM_LABEL_LENGTH);

/** One expense item row as shown on the expense (data model `expense_items` table). */
export const Item = z.strictObject({
  id: ItemId,
  kind: ItemKind,
  label: ItemLabel,
  /** A receipt line's name as printed, when `label` is a readable name for it. */
  printed_name: z.optional(ItemLabel),
  amount: MinorAmount,
  assignee_ids: z.array(MemberId).check(z.maxLength(MAX_MEMBERS_PER_GROUP, { abort: true })),
});
export type Item = z.infer<typeof Item>;

/** Expense item rows: receipt lines plus discount, tax, service, and tip rows. */
export const ExpenseItems = z
  .array(Item)
  .check(z.maxLength(MAX_EXPENSE_ITEM_ROWS, { abort: true }));
