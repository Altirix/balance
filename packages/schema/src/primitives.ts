import { z } from 'zod';
import { ItemId, MemberId } from './ids';

/** Largest absolute money value in minor units (04 Algorithms section 1.3). */
export const MAX_MINOR_AMOUNT = 9_999_999_999_999;

/** ISO 4217 currency code: three upper-case letters. Membership in the exponent table is checked in core. */
export const CurrencyCode = z.string().regex(/^[A-Z]{3}$/, 'Expected an ISO 4217 code');
/** Currency code type. */
export type CurrencyCode = z.infer<typeof CurrencyCode>;

/** Signed integer money value in minor units, within the core range limit (D09, I11). */
export const MinorAmount = z.int().min(-MAX_MINOR_AMOUNT).max(MAX_MINOR_AMOUNT);
/** Minor-unit amount type. */
export type MinorAmount = z.infer<typeof MinorAmount>;

/** Minor-unit amount that is 0 or more. */
export const NonNegativeMinorAmount = MinorAmount.min(0);

/** Minor-unit amount that is greater than 0. */
export const PositiveMinorAmount = MinorAmount.min(1);

/** Calendar date `YYYY-MM-DD` in the group time zone (G6, D28). */
export const IsoDate = z.iso.date();
/** Calendar date type. */
export type IsoDate = z.infer<typeof IsoDate>;

/** UTC timestamp in ISO 8601 form with a `Z` suffix. */
export const Timestamp = z.iso.datetime();
/** Timestamp type. */
export type Timestamp = z.infer<typeof Timestamp>;

/** IANA time zone name, checked by shape only (D28). */
export const TimeZone = z
  .string()
  .max(64)
  .regex(/^(?:UTC|[A-Za-z][A-Za-z_-]*(?:\/[A-Za-z0-9_+-]+)+)$/, 'Expected an IANA time zone');
/** Time zone type. */
export type TimeZone = z.infer<typeof TimeZone>;

/** Largest number of significant digits in a rate (04 Algorithms section 4.2). */
export const MAX_RATE_SIGNIFICANT_DIGITS = 10;

/** Counts significant digits of a plain decimal string. Trailing fraction zeros do not count. */
function significantDigits(decimal: string): number {
  const [intPart = '', fracPart = ''] = decimal.split('.');
  const digits = (intPart + fracPart.replace(/0+$/, '')).replace(/^0+/, '');
  return digits.length;
}

/**
 * Exchange rate as a plain positive decimal string, never a float (D09, D11).
 * Base units for 1 original unit. At most 10 significant digits.
 */
export const Rate = z
  .string()
  .max(32)
  .regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/, 'Expected a plain decimal string')
  .refine((s) => /[1-9]/.test(s), 'Rate must be greater than 0')
  .refine(
    (s) => significantDigits(s) <= MAX_RATE_SIGNIFICANT_DIGITS,
    `Rate has more than ${MAX_RATE_SIGNIFICANT_DIGITS} significant digits`,
  );
/** Rate type. */
export type Rate = z.infer<typeof Rate>;

/** Source of an expense rate, as named in the `expenses.rate_source` column. */
export const RateSource = z.enum(['provider', 'manual', 'provisional']);
/** Rate source type. */
export type RateSource = z.infer<typeof RateSource>;

/** True when the text has a C0 control character or DEL. Line feed is allowed when `allowLf`. */
function hasControlChars(text: string, allowLf: boolean): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code < 0x20 && !(allowLf && code === 0x0a)) || code === 0x7f) return true;
  }
  return false;
}

/** One-line display text of 1 to `max` characters without control characters. */
export function label(max: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((t) => !hasControlChars(t, false), 'Control characters');
}

/** Free text note of up to 2000 characters. Line feeds are allowed. Null when empty. */
export const Note = z
  .string()
  .max(2000)
  .refine((t) => !hasControlChars(t, true), 'Control characters')
  .nullable();

/** Lower-case hex SHA-256 digest. */
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'Expected a lower-case SHA-256 hex');

/** Split methods (glossary, F03). */
export const SPLIT_METHODS = ['equal', 'exact', 'percent', 'weight', 'item'] as const;
/** Split method enum schema. */
export const SplitMethod = z.enum(SPLIT_METHODS);
/** Split method type. */
export type SplitMethod = z.infer<typeof SplitMethod>;

/** 100% in basis points (04 Algorithms section 2.2). */
export const BASIS_POINTS_TOTAL = 10_000;
/** Largest weight in thousandths (04 Algorithms section 2.2). */
export const MAX_WEIGHT_THOUSANDTHS = 1_000_000_000;

/**
 * Check (trivial cross-field, not a money invariant): each member appears at most once in a list.
 * Sum rules such as I04, I05, I14, I15 stay in packages/core.
 */
function uniqueMembers<T extends { member_id: string }>(rows: T[]): boolean {
  return new Set(rows.map((r) => r.member_id)).size === rows.length;
}

/** Equal split input: the included participants. */
export const EqualSplitInputs = z.strictObject({
  participants: z
    .array(z.strictObject({ member_id: MemberId }))
    .min(1)
    .refine(uniqueMembers, 'Duplicate member'),
});

/** Exact split input: one amount in minor units for each participant. */
export const ExactSplitInputs = z.strictObject({
  participants: z
    .array(z.strictObject({ member_id: MemberId, amount: MinorAmount }))
    .min(1)
    .refine(uniqueMembers, 'Duplicate member'),
});

/** Percent split input: basis points (1% = 100) for each participant, 0 to 10000 each. */
export const PercentSplitInputs = z.strictObject({
  participants: z
    .array(
      z.strictObject({
        member_id: MemberId,
        basis_points: z.int().min(0).max(BASIS_POINTS_TOTAL),
      }),
    )
    .min(1)
    .refine(uniqueMembers, 'Duplicate member'),
});

/** Weight split input: thousandths (1.5 = 1500) for each participant. */
export const WeightSplitInputs = z.strictObject({
  participants: z
    .array(
      z.strictObject({
        member_id: MemberId,
        thousandths: z.int().min(0).max(MAX_WEIGHT_THOUSANDTHS),
      }),
    )
    .min(1)
    .refine(uniqueMembers, 'Duplicate member'),
});

/** One assignee of a receipt item with an integer assignment weight (default 1). */
export const ItemAssignee = z.strictObject({
  member_id: MemberId,
  weight: z.int().min(1).max(MAX_WEIGHT_THOUSANDTHS).default(1),
});

/** One receipt line for the item split. Price is after any line discount (04 section 3.2). */
export const ItemSplitLine = z.strictObject({
  item_id: ItemId,
  price: NonNegativeMinorAmount,
  assignees: z.array(ItemAssignee).min(1).refine(uniqueMembers, 'Duplicate member'),
});

/** Item split input: receipt lines plus receipt-level discount, tax, and tip (04 section 3). */
export const ItemSplitInputs = z.strictObject({
  items: z.array(ItemSplitLine).min(1),
  discount: NonNegativeMinorAmount,
  tax: NonNegativeMinorAmount,
  tax_included: z.boolean(),
  tip: NonNegativeMinorAmount,
});

/** Split rule with method-specific inputs, discriminated on `method`. */
export const Split = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('equal'), inputs: EqualSplitInputs }),
  z.strictObject({ method: z.literal('exact'), inputs: ExactSplitInputs }),
  z.strictObject({ method: z.literal('percent'), inputs: PercentSplitInputs }),
  z.strictObject({ method: z.literal('weight'), inputs: WeightSplitInputs }),
  z.strictObject({ method: z.literal('item'), inputs: ItemSplitInputs }),
]);
/** Split type. */
export type Split = z.infer<typeof Split>;

/** Split rule for a preset: percent or weight only (04 Algorithms section 6.3). */
export const PresetSplit = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('percent'), inputs: PercentSplitInputs }),
  z.strictObject({ method: z.literal('weight'), inputs: WeightSplitInputs }),
]);
/** Preset split type. */
export type PresetSplit = z.infer<typeof PresetSplit>;

/** One share line: original and base amounts (data model `shares` table). Sign rule is in core. */
export const Share = z.strictObject({
  member_id: MemberId,
  amount: MinorAmount,
  base_amount: MinorAmount,
});
/** Share type. */
export type Share = z.infer<typeof Share>;

/** One payer line: original and base amounts (data model `expense_payers` table). */
export const Payer = z.strictObject({
  member_id: MemberId,
  amount: MinorAmount,
  base_amount: MinorAmount,
});
/** Payer type. */
export type Payer = z.infer<typeof Payer>;

/** Kinds of expense item rows (data model `expense_items.kind`). */
export const ItemKind = z.enum(['item', 'discount', 'tax', 'tip']);
/** Item kind type. */
export type ItemKind = z.infer<typeof ItemKind>;

/** One expense item row as shown on the expense (data model `expense_items` table). */
export const Item = z.strictObject({
  id: ItemId,
  kind: ItemKind,
  label: label(200),
  amount: MinorAmount,
  assignee_ids: z.array(MemberId),
});
/** Item type. */
export type Item = z.infer<typeof Item>;

/** List schema whose rows each name a member at most once. */
export function uniqueMemberList<T extends z.ZodType<{ member_id: string }>>(row: T) {
  return z.array(row).refine(uniqueMembers, 'Duplicate member');
}
