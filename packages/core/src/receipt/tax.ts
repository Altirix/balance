import {
  MAX_RECEIPT_TAX_GROUPS,
  MAX_TAX_CODE_LENGTH,
  TaxRatePercent,
  type ScanDraft,
  type ScanDraftItem,
  type ScanDraftTaxGroup,
  type ScanWarning,
} from '@balance/schema';
import { MONEY_MAX_ABS } from '../money/limits';

/*
 * Tax codes and tax groups of a receipt (04 Algorithms section 3.11). Pure helpers that both
 * readers (server scan and on-device text parser) and the draft step share, so the rules are
 * written once. Money is integer minor units, rates are decimal text read with integer maths.
 */

/** One rate as an integer: the percent times 10,000 (`20` is 200,000, `8.875` is 88,750). */
const RATE_SCALE = 10_000n;
const PERCENT_SCALE = 100n * RATE_SCALE;

/**
 * Reads a tax rate text (`20`, `20.00`, `8.875`) as the percent times 10,000, or null when it is
 * not a valid `TaxRatePercent`.
 */
export function parseTaxRate(rate: string): bigint | null {
  if (!TaxRatePercent.safeParse(rate).success) return null;
  const dot = rate.indexOf('.');
  const whole = dot === -1 ? rate : rate.slice(0, dot);
  const frac = (dot === -1 ? '' : rate.slice(dot + 1)).padEnd(4, '0');
  return BigInt(whole) * RATE_SCALE + BigInt(frac);
}

/**
 * Cleans a printed tax code: upper case, letters and digits only, 1 to 4 characters (`a` gives
 * `A`, ` T ` gives `T`, `A*` gives `A`). Null when nothing usable is left or it is too long.
 */
export function normalizeTaxCode(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw.length > 16) return null;
  let out = '';
  for (const ch of raw.toUpperCase()) {
    if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) out += ch;
  }
  return out.length >= 1 && out.length <= MAX_TAX_CODE_LENGTH ? out : null;
}

/**
 * Cleans a printed rate into a `TaxRatePercent` text: `20.00%` gives `20`, `5,5` gives `5.5`,
 * a JSON number 8.875 gives `8.875`. Null when it is not a percent from 0 to 100 with at most 4
 * decimals.
 */
export function normalizeTaxRate(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let text = typeof raw === 'number' ? (Number.isFinite(raw) ? String(raw) : '') : raw;
  if (text.length > 16 || /[eE]/.test(text)) return null;
  text = text.trim().replace('%', '').trim().replace(',', '.');
  if (!/^\d{1,3}(?:\.\d{1,8})?$/.test(text)) return null;
  // Drop leading zeros of the whole part and trailing zeros of the fraction.
  let [whole = '', frac = ''] = text.split('.');
  whole = whole.replace(/^0+(?=\d)/, '');
  frac = frac.replace(/0+$/, '');
  const canonical = frac === '' ? whole : `${whole}.${frac}`;
  return parseTaxRate(canonical) === null ? null : canonical;
}

/** Rounds `num / den` (den > 0) half away from zero. */
function divRoundHalfAway(num: bigint, den: bigint): bigint {
  const negative = num < 0n;
  const abs = negative ? -num : num;
  const q = (2n * abs + den) / (2n * den);
  return negative ? -q : q;
}

/**
 * Tax at `rate` on `amount` minor units, rounded half away from zero (04 section 3.11).
 * `included` false: `amount` is before tax, tax = amount x r / 100.
 * `included` true: `amount` holds the tax, tax = amount x r / (100 + r).
 * Throws RangeError on a rate that `parseTaxRate` refuses.
 */
export function taxFromRate(amount: number, rate: string, included: boolean): number {
  const r = parseTaxRate(rate);
  if (r === null) throw new RangeError(`rate ${rate} is not a percent`);
  const den = included ? PERCENT_SCALE + r : PERCENT_SCALE;
  return Number(divRoundHalfAway(BigInt(amount) * r, den));
}

/** A line that can take a coupon: its list price, coupons so far, and tax code. */
export interface CouponTarget {
  readonly line_minor: number;
  readonly coupon_minor?: number | undefined;
  readonly tax_code?: string | null | undefined;
}

/**
 * Puts a coupon (a negative line printed right after its item, size `amount` > 0, with tax code
 * `code`) on that item (04 section 3.11). It fits when the codes are equal or one is missing, and
 * the coupons stay at most the list price. An item with no code takes the code of the coupon.
 * Returns the new item, or null when the coupon does not fit (the reader then makes it a
 * receipt discount).
 */
export function attachCoupon<T extends CouponTarget>(
  item: T,
  amount: number,
  code: string | null,
): T | null {
  const own = item.tax_code ?? null;
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  if (own !== null && code !== null && own !== code) return null;
  const coupons = (item.coupon_minor ?? 0) + amount;
  if (coupons > item.line_minor) return null;
  return { ...item, coupon_minor: coupons, tax_code: own ?? code ?? undefined };
}

/** What `inferTaxMode` needs. All amounts in minor units. */
export interface TaxModeInput {
  /** Sum of the lines after their coupons, before the receipt discount. */
  readonly lines: number;
  /** `lines - discount + service + tip`. */
  readonly base: number;
  /** The tax total, 0 when none. */
  readonly tax: number;
  /** The printed total, or null. */
  readonly total: number | null;
  /** Printed nets of the tax groups, or null when a group has none. */
  readonly groupNets: readonly number[] | null;
  /** What the receipt or the model said, if anything. */
  readonly stated: boolean | null | undefined;
}

/** Result of `inferTaxMode`. */
export interface TaxMode {
  /** True: the prices hold the tax. False: the tax is added. Undefined: cannot be told. */
  readonly taxIncluded: boolean | undefined;
  /** The total to use: the printed one, or the printed one plus the tax (see below). */
  readonly total: number | null;
  /** True when the total read was the total before tax, so the tax was added to it. */
  readonly totalExcludesTax: boolean;
}

/**
 * Tells whether the prices include the tax (04 section 3.11). The sums decide first, then the
 * receipt or the model:
 * 1. With a printed net for every tax group: lines equal to the nets mean the tax goes on top;
 *    lines equal to nets plus tax mean the prices include it.
 * 2. With a printed total: base plus tax equal to it means on top; base equal to it means included.
 * 3. Else `stated`.
 * When the tax goes on top and the total read equals the base (the "total excl. VAT" line was
 * read as the total), the total becomes base plus tax.
 */
export function inferTaxMode(input: TaxModeInput): TaxMode {
  const { lines, base, tax, total } = input;
  let mode: boolean | undefined;
  if (tax > 0 && input.groupNets !== null && input.groupNets.length > 0) {
    const nets = input.groupNets.reduce((n, v) => n + v, 0);
    if (lines === nets) mode = false;
    else if (lines === nets + tax) mode = true;
  }
  if (mode === undefined && tax > 0 && total !== null) {
    if (base + tax === total) mode = false;
    else if (base === total) mode = true;
  }
  if (mode === undefined) mode = input.stated ?? undefined;
  const excludes =
    mode === false && tax > 0 && total !== null && total === base && base + tax <= MONEY_MAX_ABS;
  return { taxIncluded: mode, total: excludes ? base + tax : total, totalExcludesTax: excludes };
}

/** A line for `inferTaxCodes`. */
export interface TaxCodeLine {
  readonly line_minor: number;
  readonly coupon_minor?: number | undefined;
  readonly tax_code?: string | null | undefined;
}

/** A group for `inferTaxCodes` and the checks: as printed. */
export interface PrintedTaxGroup {
  readonly code: string;
  readonly rate?: string | null | undefined;
  readonly net_minor?: number | null | undefined;
  readonly tax_minor?: number | null | undefined;
}

function netOf(line: TaxCodeLine): number {
  return line.line_minor - (line.coupon_minor ?? 0);
}

/** The sum that the lines of a group must reach, or null when the summary does not tell. */
function expectedLines(group: PrintedTaxGroup, included: boolean): number | null {
  const net = group.net_minor ?? null;
  if (net === null) return null;
  if (!included) return net;
  const tax = group.tax_minor ?? null;
  return tax === null ? null : net + tax;
}

/**
 * Codes for lines whose code is missing or names no group, told from the tax summary (04
 * section 3.11): when every group but one adds up and the open lines fill exactly the gap of the
 * last one, they take its code; else a single open line takes the code of the one group whose gap
 * equals its amount. Returns the code of each line (null when still unknown) and the indexes of
 * the lines that got a code here.
 */
export function inferTaxCodes(
  lines: readonly TaxCodeLine[],
  groups: readonly PrintedTaxGroup[],
  taxIncluded: boolean,
): { codes: (string | null)[]; inferred: number[] } {
  const known = new Set(groups.map((g) => g.code));
  const codes = lines.map((l) => {
    const code = l.tax_code ?? null;
    return code !== null && known.has(code) ? code : null;
  });
  const open = codes.flatMap((c, i) => (c === null ? [i] : []));
  if (open.length === 0 || groups.length === 0) return { codes, inferred: [] };
  const gaps = new Map<string, number>();
  for (const g of groups) {
    const expected = expectedLines(g, taxIncluded);
    if (expected === null) return { codes, inferred: [] };
    let sum = 0;
    lines.forEach((l, i) => {
      if (codes[i] === g.code) sum += netOf(l);
    });
    gaps.set(g.code, expected - sum);
  }
  const openSum = open.reduce((n, i) => n + netOf(lines[i] as TaxCodeLine), 0);
  const withGap = [...gaps.entries()].filter(([, gap]) => gap !== 0);
  const inferred: number[] = [];
  if (withGap.length === 1 && (withGap[0] as [string, number])[1] === openSum) {
    const code = (withGap[0] as [string, number])[0];
    for (const i of open) codes[i] = code;
    return { codes, inferred: open };
  }
  for (const i of open) {
    const amount = netOf(lines[i] as TaxCodeLine);
    const match = [...gaps.entries()].filter(([, gap]) => gap !== 0 && gap === amount);
    if (match.length !== 1) continue;
    const code = (match[0] as [string, number])[0];
    codes[i] = code;
    gaps.set(code, (gaps.get(code) ?? 0) - amount);
    inferred.push(i);
  }
  return { codes, inferred };
}

/**
 * The tax of a printed group: the printed amount, else rate times the sum of its lines, else
 * null. `lineSum` is the sum of the lines with its code after coupons.
 */
export function groupTaxAmount(
  group: PrintedTaxGroup,
  lineSum: number,
  taxIncluded: boolean,
): number | null {
  if (group.tax_minor !== null && group.tax_minor !== undefined) return group.tax_minor;
  const rate = group.rate ?? null;
  if (rate === null || parseTaxRate(rate) === null) return null;
  const base = group.net_minor ?? null;
  if (base !== null) return taxFromRate(base, rate, false);
  return lineSum > 0 ? taxFromRate(lineSum, rate, taxIncluded) : 0;
}

/**
 * The tax checks of a scan draft (04 section 3.11), as warnings. Both readers add them after
 * their own checks. Never throws. The codes:
 * - `tax_code_unknown` (`index`): an item code that no group names, when there are groups.
 * - `tax_rate_mismatch` (`tax_code`): printed tax differs from rate x net by more than rounding,
 *   which is half a minor unit for each line of the group, at least 1.
 * - `tax_group_net_mismatch` (`tax_code`): the lines of the code differ from the printed net
 *   (plus the tax when included).
 * - `tax_group_empty` (`tax_code`): a group with tax but no lines with that code.
 * - `tax_groups_mismatch` (`difference_minor`): group taxes do not sum to `tax_minor`.
 * - `item_count_mismatch`: quantities do not sum to `item_count`.
 * - `savings_mismatch` (`difference_minor`): coupons plus discount differ from `savings_minor`.
 */
export function scanTaxWarnings(draft: ScanDraft): ScanWarning[] {
  const warnings: ScanWarning[] = [];
  const included = draft.tax_included === true;
  const groups = (draft.tax_groups ?? []).slice(0, MAX_RECEIPT_TAX_GROUPS);
  const codes = new Set(groups.map((g) => g.code));
  if (groups.length > 0) {
    draft.items.forEach((item, index) => {
      if (item.tax_code !== undefined && !codes.has(item.tax_code)) {
        warnings.push({ code: 'tax_code_unknown', index });
      }
    });
  }
  let sum: number | null = 0;
  for (const g of groups) {
    const amount = checkGroup(g, draft.items, included, warnings);
    sum = sum === null || amount === null ? null : sum + amount;
  }
  if (groups.length > 0 && sum !== null && sum !== draft.tax_minor) {
    warnings.push(differenceWarning('tax_groups_mismatch', draft.tax_minor - sum));
  }
  if (draft.item_count !== undefined) {
    const count = draft.items.reduce((n, i) => n + i.quantity, 0);
    if (count !== draft.item_count) warnings.push({ code: 'item_count_mismatch' });
  }
  if (draft.savings_minor !== undefined) {
    const saved = draft.items.reduce((n, i) => n + (i.coupon_minor ?? 0), 0) + draft.discount_minor;
    if (saved !== draft.savings_minor) {
      warnings.push(differenceWarning('savings_mismatch', draft.savings_minor - saved));
    }
  }
  return warnings;
}

/** A mismatch warning, with the difference when it is in the money range. */
function differenceWarning(
  code: 'tax_groups_mismatch' | 'savings_mismatch',
  difference: number,
): ScanWarning {
  return Math.abs(difference) <= MONEY_MAX_ABS ? { code, difference_minor: difference } : { code };
}

/** The checks of one tax group. Returns its tax amount, or null when it is not known. */
function checkGroup(
  g: ScanDraftTaxGroup,
  items: readonly ScanDraftItem[],
  included: boolean,
  warnings: ScanWarning[],
): number | null {
  const mine = items.filter((i) => i.tax_code === g.code);
  const lineSum = mine.reduce((n, i) => n + netOf(i), 0);
  const amount = groupTaxAmount(g, lineSum, included);
  if (g.rate !== undefined && g.tax_minor !== undefined) {
    const fromNet = g.net_minor !== undefined;
    const expected = taxFromRate(g.net_minor ?? lineSum, g.rate, fromNet ? false : included);
    const tolerance = Math.max(1, Math.ceil(mine.length / 2));
    if (Math.abs(expected - g.tax_minor) > tolerance) {
      warnings.push({ code: 'tax_rate_mismatch', tax_code: g.code });
    }
  }
  const expectedSum = expectedLines(g, included);
  if (expectedSum !== null && mine.length > 0 && expectedSum !== lineSum) {
    warnings.push({ code: 'tax_group_net_mismatch', tax_code: g.code });
  }
  if ((amount ?? 0) > 0 && lineSum <= 0) {
    warnings.push({ code: 'tax_group_empty', tax_code: g.code });
  }
  return amount;
}
