import { currencyExponent } from '../../money/currency';
import type {
  ReceiptCheck,
  ReceiptCheckResult,
  ReceiptLayoutWarning,
  ReceiptLine,
  ReceiptTotals,
} from './layout-types';

/*
 * Checks of the item lines against the printed numbers of a receipt (04 Algorithms section
 * 3.10): the item count, the total, each row of the tax table, the coupon count, and the
 * savings. The numbers also tell whether the prices include the tax: the lines add up either to
 * the amount paid (tax included) or to the total before tax (tax on top).
 *
 * The checks also repair, and say so in a warning: a doubtful line at a photo seam is kept or
 * dropped, and a second reading of an amount is taken, by what makes the count and the total
 * agree; a line without a tax code gets the only code that balances the tax table.
 */

/** Most yes or no choices (doubtful lines, second readings) tried together: 2^12 cases. */
const MAX_CHOICES = 12;
/** Most lines without a tax code that the table repair tries. */
const MAX_UNKNOWN_CODES = 8;
/** Most code assignments tried. */
const MAX_ASSIGNMENTS = 4096;

/** Options of the checks. */
export interface ReceiptCheckOptions {
  /** Currency of the receipt: sets the decimal places of the amounts in the messages. */
  readonly currency: string;
}

/** An amount as text: `454.75`, `-2.00`. */
export function formatMinor(minor: number, exponent: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  if (exponent === 0) return `${sign}${abs}`;
  const scale = 10 ** exponent;
  const whole = Math.floor(abs / scale);
  const frac = String(abs % scale).padStart(exponent, '0');
  return `${sign}${whole}.${frac}`;
}

/** Links each coupon (negative line) to the nearest item above it. */
export function linkCoupons(lines: readonly ReceiptLine[]): ReceiptLine[] {
  let last = -1;
  return lines.map((line, index) => {
    if (line.lineMinor >= 0) {
      last = index;
      return line.discountOf === null ? line : { ...line, discountOf: null };
    }
    const discountOf = last >= 0 ? last : null;
    return line.discountOf === discountOf ? line : { ...line, discountOf };
  });
}

interface Sums {
  readonly count: number;
  readonly lineSum: number;
  readonly byCode: ReadonlyMap<string, number>;
  readonly coupons: number;
  readonly couponSum: number;
}

function sumsOf(lines: readonly ReceiptLine[]): Sums {
  let count = 0;
  let lineSum = 0;
  let coupons = 0;
  let couponSum = 0;
  const byCode = new Map<string, number>();
  for (const line of lines) {
    lineSum += line.lineMinor;
    if (line.lineMinor < 0) {
      coupons += 1;
      couponSum -= line.lineMinor;
    } else count += line.quantity;
    if (line.taxCode !== null) {
      byCode.set(line.taxCode, (byCode.get(line.taxCode) ?? 0) + line.lineMinor);
    }
  }
  return { count, lineSum, byCode, coupons, couponSum };
}

/** The printed number the lines should add up to, for a tax mode. */
function lineTarget(totals: ReceiptTotals, included: boolean): number | null {
  if (included) return totals.totalMinor ?? totals.paymentMinor;
  if (totals.totalExclMinor !== null) return totals.totalExclMinor;
  const paid = totals.totalMinor ?? totals.paymentMinor;
  if (paid !== null && totals.taxMinor !== null) return paid - totals.taxMinor;
  let net = 0;
  for (const g of totals.taxGroups) {
    if (g.netMinor === null) return null;
    net += g.netMinor;
  }
  return totals.taxGroups.length > 0 ? net : null;
}

/** The tax table row a code should add up to, for a tax mode. */
function groupTargets(totals: ReceiptTotals, included: boolean): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of totals.taxGroups) {
    if (g.code === null) continue;
    let target: number | null;
    if (included) {
      target =
        g.grossMinor ?? (g.netMinor !== null && g.taxMinor !== null ? g.netMinor + g.taxMinor : null);
    } else target = g.netMinor;
    if (target !== null) out.set(g.code, target);
  }
  return out;
}

/** All checks of the lines for a tax mode (null: the mode-free checks only). */
function evaluate(
  lines: readonly ReceiptLine[],
  totals: ReceiptTotals,
  included: boolean | null,
): ReceiptCheck[] {
  const s = sumsOf(lines);
  const checks: ReceiptCheck[] = [];
  if (totals.itemsSold !== null) {
    checks.push({
      name: 'items_sold',
      expected: totals.itemsSold,
      actual: s.count,
      ok: totals.itemsSold === s.count,
    });
  }
  if (included !== null) {
    const target = lineTarget(totals, included);
    if (target !== null) {
      checks.push({ name: 'total', expected: target, actual: s.lineSum, ok: target === s.lineSum });
    }
    for (const [code, target] of groupTargets(totals, included)) {
      const actual = s.byCode.get(code) ?? 0;
      checks.push({ name: 'tax_group', taxCode: code, expected: target, actual, ok: actual === target });
    }
  }
  if (totals.totalExclMinor !== null && totals.taxMinor !== null && totals.totalMinor !== null) {
    const actual = totals.totalExclMinor + totals.taxMinor;
    checks.push({
      name: 'totals',
      expected: totals.totalMinor,
      actual,
      ok: actual === totals.totalMinor,
    });
  }
  if (totals.paymentMinor !== null && totals.totalMinor !== null) {
    checks.push({
      name: 'payment',
      expected: totals.totalMinor,
      actual: totals.paymentMinor,
      ok: totals.paymentMinor === totals.totalMinor,
    });
  }
  if (totals.couponCount !== null) {
    checks.push({
      name: 'coupon_count',
      expected: totals.couponCount,
      actual: s.coupons,
      ok: s.coupons === totals.couponCount,
    });
  }
  if (totals.savingsMinor !== null) {
    checks.push({
      name: 'savings',
      expected: totals.savingsMinor,
      actual: s.couponSum,
      ok: s.couponSum === totals.savingsMinor,
    });
  }
  return checks;
}

/** Checks that depend on which lines there are and their amounts, not on the tax codes. */
function lineScore(checks: readonly ReceiptCheck[]): number {
  let n = 0;
  for (const c of checks) {
    if (c.name === 'tax_group' || c.name === 'totals' || c.name === 'payment') continue;
    n += c.ok ? 1 : 0;
  }
  return n;
}

function okCount(checks: readonly ReceiptCheck[]): number {
  return checks.filter((c) => c.ok).length;
}

/** Which tax mode the numbers say. Null when they do not tell. */
function taxMode(lines: readonly ReceiptLine[], totals: ReceiptTotals): boolean | null {
  const s = sumsOf(lines);
  const onTop = lineTarget(totals, false);
  const inside = lineTarget(totals, true);
  const tax = totals.taxMinor ?? totals.taxGroups.reduce((n, g) => n + (g.taxMinor ?? 0), 0);
  if (tax === 0 && totals.taxMinor !== null) return true;
  const onTopOk = onTop !== null && onTop === s.lineSum;
  const insideOk = inside !== null && inside === s.lineSum;
  if (onTopOk !== insideOk) return insideOk;
  // The tax table rows: lines of a code add up to its net or to its gross.
  let net = 0;
  let gross = 0;
  for (const [code, target] of groupTargets(totals, false)) {
    if ((s.byCode.get(code) ?? 0) === target) net += 1;
  }
  for (const [code, target] of groupTargets(totals, true)) {
    if ((s.byCode.get(code) ?? 0) === target) gross += 1;
  }
  if (net !== gross) return gross > net;
  // Nearer target, when the lines are only a little off (a misread amount).
  if (onTop !== null && inside !== null && onTop !== inside) {
    const a = Math.abs(onTop - s.lineSum);
    const b = Math.abs(inside - s.lineSum);
    const gap = Math.abs(inside - onTop);
    if (a * 4 < gap && a < b) return false;
    if (b * 4 < gap && b < a) return true;
  }
  return null;
}

/** One yes or no choice of the line repair. */
type Choice =
  | { readonly kind: 'doubtful'; readonly index: number }
  | { readonly kind: 'alt'; readonly index: number };

/** The lines for a set of choices (bit k set: choice k taken). */
function apply(lines: readonly ReceiptLine[], choices: readonly Choice[], mask: number): ReceiptLine[] {
  const drop = new Set<number>();
  const alt = new Set<number>();
  choices.forEach((c, k) => {
    if ((mask & (1 << k)) === 0) return;
    if (c.kind === 'doubtful') drop.add(c.index);
    else alt.add(c.index);
  });
  const out: ReceiptLine[] = [];
  lines.forEach((line, index) => {
    if (drop.has(index)) return;
    if (alt.has(index) && line.altLineMinor !== null) {
      out.push({ ...line, lineMinor: line.altLineMinor, altLineMinor: line.lineMinor });
    } else out.push(line);
  });
  return out;
}

function bits(mask: number): number {
  let n = 0;
  for (let m = mask; m !== 0; m &= m - 1) n += 1;
  return n;
}

function label(line: ReceiptLine, exponent: number): string {
  const name = line.name === '' ? 'no name' : line.name;
  return `${name} ${formatMinor(line.lineMinor, exponent)}`;
}

/**
 * Checks the lines against the printed totals and repairs what the numbers settle. Every repair
 * is stated in a warning. Pure.
 */
export function checkReceipt(
  input: readonly ReceiptLine[],
  totals: ReceiptTotals,
  options: ReceiptCheckOptions,
): ReceiptCheckResult {
  const exponent = currencyExponent(options.currency);
  const money = (minor: number): string => formatMinor(minor, exponent);
  const warnings: ReceiptLayoutWarning[] = [];
  let lines = linkCoupons(input);

  // 1. The line repair: doubtful lines and second readings, chosen by the count and the total.
  const choices: Choice[] = [];
  lines.forEach((line, index) => {
    if (line.doubtful) choices.push({ kind: 'doubtful', index });
  });
  lines.forEach((line, index) => {
    if (line.altLineMinor !== null) choices.push({ kind: 'alt', index });
  });
  const used = choices.slice(0, MAX_CHOICES);
  const modes: (boolean | null)[] = [false, true];
  let bestMask = 0;
  let bestScore = -1;
  for (let mask = 0; mask < 1 << used.length; mask += 1) {
    const candidate = apply(lines, used, mask);
    for (const mode of modes) {
      const score = lineScore(evaluate(candidate, totals, mode));
      const better =
        score > bestScore || (score === bestScore && bits(mask) < bits(bestMask));
      if (better) {
        bestScore = score;
        bestMask = mask;
      }
    }
  }
  const defaultScore = Math.max(
    lineScore(evaluate(lines, totals, false)),
    lineScore(evaluate(lines, totals, true)),
  );
  const mask = bestScore > defaultScore ? bestMask : 0;
  const repaired = apply(lines, used, mask);
  const confirmed = bestScore > 0;
  // Index of each input line in the repaired list (dropped lines have none).
  const moved: (number | undefined)[] = [];
  {
    let at = 0;
    const dropped = new Set(
      used.filter((c, k) => c.kind === 'doubtful' && (mask & (1 << k)) !== 0).map((c) => c.index),
    );
    lines.forEach((_line, index) => {
      if (dropped.has(index)) return;
      moved[index] = at;
      at += 1;
    });
  }
  used.forEach((c, k) => {
    const taken = (mask & (1 << k)) !== 0;
    const line = lines[c.index] as ReceiptLine;
    const at = moved[c.index];
    const where = at === undefined ? {} : { line: at };
    if (c.kind === 'doubtful') {
      warnings.push({
        code: taken ? 'seam_line_dropped' : 'seam_line_kept',
        message: taken
          ? `${label(line, exponent)}: seen in only one of two overlapping photos; dropped, because the item count and the total agree without it.`
          : `${label(line, exponent)}: seen in only one of two overlapping photos; kept${confirmed && mask !== 0 ? ', because the item count and the total agree with it' : ''}. Check it.`,
        ...where,
        pages: [line.page],
      });
    } else if (taken && line.altLineMinor !== null) {
      warnings.push({
        code: 'line_amount_repaired',
        message: `${line.name === '' ? 'A line' : line.name}: read as ${money(line.lineMinor)} and as ${money(line.altLineMinor)}; ${money(line.altLineMinor)} makes the checks agree.`,
        ...where,
        expected: line.altLineMinor,
        actual: line.lineMinor,
        difference: line.altLineMinor - line.lineMinor,
      });
    }
  });
  lines = linkCoupons(repaired);

  // 2. The tax codes: unknown codes get the only assignment that balances the table.
  const codes = [
    ...new Set(totals.taxGroups.map((g) => g.code).filter((c): c is string => c !== null)),
  ];
  const known = new Set(codes);
  if (codes.length > 0) {
    const unknown: number[] = [];
    lines = lines.map((line, index) => {
      if (line.taxCode !== null && known.has(line.taxCode)) return line;
      unknown.push(index);
      return line.taxCode === null ? line : { ...line, taxCode: null };
    });
    if (unknown.length > 0) {
      const mode = taxMode(lines, totals);
      const tries = mode === null ? [false, true] : [mode];
      const solutions: string[][] = [];
      const total = codes.length ** Math.min(unknown.length, MAX_UNKNOWN_CODES);
      if (unknown.length <= MAX_UNKNOWN_CODES && total <= MAX_ASSIGNMENTS) {
        for (let n = 0; n < total; n += 1) {
          const pick: string[] = [];
          let rest = n;
          for (let k = 0; k < unknown.length; k += 1) {
            pick.push(codes[rest % codes.length] as string);
            rest = Math.floor(rest / codes.length);
          }
          const trial = lines.map((line, index) => {
            const at = unknown.indexOf(index);
            return at < 0 ? line : { ...line, taxCode: pick[at] ?? null };
          });
          const fits = tries.some((m) => {
            const groups = evaluate(trial, totals, m).filter((c) => c.name === 'tax_group');
            return groups.length > 0 && groups.every((c) => c.ok);
          });
          if (fits) {
            solutions.push(pick);
            if (solutions.length > 1) break;
          }
        }
      }
      const only = solutions.length === 1 ? solutions[0] : undefined;
      if (only !== undefined) {
        lines = lines.map((line, index) => {
          const at = unknown.indexOf(index);
          if (at < 0) return line;
          const code = only[at] ?? null;
          warnings.push({
            code: 'tax_code_repaired',
            message: `${label(line, exponent)}: no tax code was read; ${code ?? '?'} is the only code that makes the tax table balance.`,
            line: index,
            ...(code === null ? {} : { taxCode: code }),
          });
          return { ...line, taxCode: code };
        });
      } else {
        for (const index of unknown) {
          const line = lines[index] as ReceiptLine;
          warnings.push({
            code: 'tax_code_missing',
            message: `${label(line, exponent)}: no tax code was read${solutions.length > 1 ? ', and more than one code would balance the tax table' : ''}. Choose it.`,
            line: index,
          });
        }
      }
    }
  }

  // 3. The final checks, with exact numbers.
  const mode = taxMode(lines, totals);
  const checks =
    mode === null
      ? okCount(evaluate(lines, totals, false)) >= okCount(evaluate(lines, totals, true))
        ? evaluate(lines, totals, false)
        : evaluate(lines, totals, true)
      : evaluate(lines, totals, mode);
  if (totals.totalMinor === null && totals.paymentMinor === null) {
    warnings.push({ code: 'total_missing', message: 'No total was read.' });
  }
  if (mode === null && (totals.taxMinor !== null || totals.taxGroups.length > 0)) {
    warnings.push({
      code: 'tax_mode_unknown',
      message:
        'The lines add up neither to the total before tax nor to the amount paid, so it is not known whether the prices include the tax.',
    });
  }
  for (const c of checks) {
    if (c.ok) continue;
    const diff = c.expected - c.actual;
    const base = { expected: c.expected, actual: c.actual, difference: diff };
    switch (c.name) {
      case 'items_sold':
        warnings.push({
          code: 'items_sold_mismatch',
          message: `${c.actual} items read, the receipt says ${c.expected} (${diff > 0 ? `${diff} missing` : `${-diff} too many`}). Coupons are not counted.`,
          ...base,
        });
        break;
      case 'total':
        warnings.push({
          code: 'total_mismatch',
          message: `The lines add up to ${money(c.actual)}, the receipt says ${money(c.expected)}${mode === false ? ' before tax' : ''} (difference ${money(diff)}).`,
          ...base,
        });
        break;
      case 'totals':
        warnings.push({
          code: 'totals_inconsistent',
          message: `Total before tax plus tax is ${money(c.actual)}, the printed total is ${money(c.expected)}.`,
          ...base,
        });
        break;
      case 'payment':
        warnings.push({
          code: 'payment_mismatch',
          message: `The payment of ${money(c.actual)} is not the printed total of ${money(c.expected)}.`,
          ...base,
        });
        break;
      case 'tax_group':
        warnings.push({
          code: 'tax_group_mismatch',
          message: `Lines with code ${c.taxCode ?? '?'} add up to ${money(c.actual)}, the tax table says ${money(c.expected)} (difference ${money(diff)}).`,
          ...(c.taxCode === undefined ? {} : { taxCode: c.taxCode }),
          ...base,
        });
        break;
      case 'coupon_count':
        warnings.push({
          code: 'coupon_count_mismatch',
          message: `${c.actual} coupons read, the receipt says ${c.expected}.`,
          ...base,
        });
        break;
      case 'savings':
        warnings.push({
          code: 'savings_mismatch',
          message: `The coupons add up to ${money(c.actual)}, the receipt says savings of ${money(c.expected)}.`,
          ...base,
        });
        break;
    }
  }
  lines.forEach((line, index) => {
    if (line.lineMinor < 0 && line.discountOf === null) {
      warnings.push({
        code: 'coupon_unlinked',
        message: `${label(line, exponent)}: a coupon with no item above it.`,
        line: index,
      });
    }
  });
  return { lines, pricesIncludeTax: mode, checks, warnings };
}
