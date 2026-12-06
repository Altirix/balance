import { formatDecimalMinor } from '../../import/decimal';
import { currencyExponent } from '../../money/currency';
import { inferTaxCodes, type PrintedTaxGroup } from '../tax';
import { forcedChoices, type ForcedChoices } from './repair';
import type {
  LayoutCheck,
  LayoutCheckResult,
  ReceiptLayoutWarning,
  LayoutLine,
  LayoutTotals,
} from './layout-types';

/*
 * Checks of the item lines against the printed numbers of a receipt (04 Algorithms section
 * 3.10): the item count, the total, each row of the tax table, the coupon count, and the
 * savings. The numbers also tell whether the prices include the tax: the lines add up either to
 * the amount paid (tax included) or to the total before tax (tax on top).
 *
 * The checks also repair, and say so in a warning: a doubtful line at a photo seam is kept or
 * dropped, and a second reading of an amount is taken, by what makes the count and the total
 * agree; a line without a tax code gets the code that balances the tax table (`inferTaxCodes`).
 */

/**
 * Characters that OCR gives for a tax code letter of a receipt, by the letter. A code read as one
 * of them is that letter when the tax table names it and no other letter of the table shares the
 * character.
 */
const CODE_LOOKALIKES: Readonly<Record<string, string>> = {
  A: '4RHMN',
  B: '83ERP',
  C: '(GO0',
  D: '0O',
  E: 'FB3',
  F: 'EP',
  I: '1L|T',
  L: '1I|',
  O: '0DQ',
  P: 'RF',
  R: 'AKP',
  S: '58$',
  T: '17I',
  V: 'Y',
  Z: '271L',
};

/** The one code of `codes` that `read` looks like, or null. */
export function lookalikeCode(read: string, codes: readonly string[]): string | null {
  const up = read.toUpperCase();
  if (codes.includes(up)) return up;
  const fits = codes.filter((c) => (CODE_LOOKALIKES[c] ?? '').includes(up));
  return fits.length === 1 ? (fits[0] as string) : null;
}

/** Options of the checks. */
export interface LayoutCheckOptions {
  /** Currency of the receipt: sets the decimal places of the amounts in the messages. */
  readonly currency: string;
}

/** Links each coupon (negative line) to the nearest item above it. */
export function linkLayoutCoupons(lines: readonly LayoutLine[]): LayoutLine[] {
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

function sumsOf(lines: readonly LayoutLine[]): Sums {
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
function lineTarget(totals: LayoutTotals, included: boolean): number | null {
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

/** The rows of the tax table with a code, each code once, as `inferTaxCodes` takes them. */
export function taxGroupsOf(totals: LayoutTotals): PrintedTaxGroup[] {
  const out: PrintedTaxGroup[] = [];
  for (const g of totals.taxGroups) {
    if (g.code === null || out.some((o) => o.code === g.code)) continue;
    out.push({ code: g.code, net_minor: g.netMinor, tax_minor: g.taxMinor });
  }
  return out;
}

/** The tax table row a code should add up to, for a tax mode. */
function groupTargets(totals: LayoutTotals, included: boolean): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of totals.taxGroups) {
    if (g.code === null) continue;
    let target: number | null;
    if (included) {
      target =
        g.grossMinor ??
        (g.netMinor !== null && g.taxMinor !== null ? g.netMinor + g.taxMinor : null);
    } else target = g.netMinor;
    if (target !== null) out.set(g.code, target);
  }
  return out;
}

/** All checks of the lines for a tax mode (null: the mode-free checks only). */
function evaluate(
  lines: readonly LayoutLine[],
  totals: LayoutTotals,
  included: boolean | null,
): LayoutCheck[] {
  const s = sumsOf(lines);
  const checks: LayoutCheck[] = [];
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
      checks.push({
        name: 'tax_group',
        taxCode: code,
        expected: target,
        actual,
        ok: actual === target,
      });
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

function okCount(checks: readonly LayoutCheck[]): number {
  return checks.filter((c) => c.ok).length;
}

/** Which tax mode the numbers say. Null when they do not tell. */
function taxMode(lines: readonly LayoutLine[], totals: LayoutTotals): boolean | null {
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
  /** A second copy of a line where two photos meet: left out unless the numbers need it. */
  | { readonly kind: 'extra'; readonly index: number }
  | { readonly kind: 'alt'; readonly index: number };

/** The lines for a set of choices (the indexes of the choices taken). */
function apply(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  taken: ReadonlySet<number>,
): LayoutLine[] {
  const drop = new Set<number>();
  const alt = new Set<number>();
  choices.forEach((c, k) => {
    if (c.kind === 'extra') {
      if (!taken.has(k)) drop.add(c.index);
      return;
    }
    if (!taken.has(k)) return;
    if (c.kind === 'doubtful') drop.add(c.index);
    else alt.add(c.index);
  });
  const out: LayoutLine[] = [];
  lines.forEach((line, index) => {
    if (drop.has(index)) return;
    if (alt.has(index) && line.altLineMinor !== null) {
      out.push({ ...line, lineMinor: line.altLineMinor, altLineMinor: line.lineMinor });
    } else out.push(line);
  });
  return out;
}

/** One printed sum that the lines must reach. */
type Part =
  | { readonly kind: 'total'; readonly target: number }
  | { readonly kind: 'group'; readonly code: string; readonly target: number }
  | { readonly kind: 'items'; readonly target: number }
  | { readonly kind: 'coupons'; readonly target: number }
  | { readonly kind: 'savings'; readonly target: number };

/** The printed sums for a tax mode (null: the mode-free ones). */
function partsOf(totals: LayoutTotals, included: boolean | null): Part[] {
  const out: Part[] = [];
  if (included !== null) {
    const target = lineTarget(totals, included);
    if (target !== null) out.push({ kind: 'total', target });
    for (const [code, t] of groupTargets(totals, included))
      out.push({ kind: 'group', code, target: t });
  }
  if (totals.itemsSold !== null) out.push({ kind: 'items', target: totals.itemsSold });
  if (totals.couponCount !== null) out.push({ kind: 'coupons', target: totals.couponCount });
  if (totals.savingsMinor !== null) out.push({ kind: 'savings', target: totals.savingsMinor });
  return out;
}

/** What one line with an amount adds to a printed sum. */
function partOf(part: Part, line: LayoutLine, amount: number): number {
  switch (part.kind) {
    case 'total':
      return amount;
    case 'group':
      return line.taxCode === part.code ? amount : 0;
    case 'items':
      return amount >= 0 ? line.quantity : 0;
    case 'coupons':
      return amount < 0 ? 1 : 0;
    case 'savings':
      return amount < 0 ? -amount : 0;
  }
}

/** What a choice changes in each printed sum. */
function choiceDelta(
  lines: readonly LayoutLine[],
  choice: Choice,
  parts: readonly Part[],
): number[] {
  const line = lines[choice.index] as LayoutLine;
  return parts.map((part) => {
    const now = partOf(part, line, line.lineMinor);
    if (choice.kind === 'doubtful') return -now;
    if (choice.kind === 'extra') return now;
    return partOf(part, line, line.altLineMinor ?? line.lineMinor) - now;
  });
}

/** The forced choices for some printed sums, or null when the sums settle nothing. */
function forcedFor(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  parts: readonly Part[],
): ForcedChoices | null {
  if (parts.length === 0) return null;
  const target = parts.map((part) => {
    let sum = 0;
    for (const line of lines)
      if (line.speculative !== true) sum += partOf(part, line, line.lineMinor);
    return part.target - sum;
  });
  const deltas = choices.map((c) => choiceDelta(lines, c, parts));
  return forcedChoices(deltas, target);
}

/**
 * The choices that the printed numbers force. First all the sums together, in each tax mode
 * that has a total; a choice is taken when every balancing set in every mode takes it. Then the
 * same without the sums of the tax codes. When still no set balances (a line is missing, say),
 * each tax code, the coupons, and the item count are settled on their own, the same way.
 */
function settleChoices(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  totals: LayoutTotals,
): Set<number> {
  if (choices.length === 0) return new Set();
  const intersect = (runs: readonly ForcedChoices[]): number[] => {
    const first = runs[0];
    if (first === undefined || runs.some((r) => r.open)) return [];
    return first.forced.filter((k) => runs.every((r) => r.forced.includes(k)));
  };
  // All sums; then all but the sums of the tax codes (a line whose code was not read is in none
  // of them).
  for (const withGroups of [true, false]) {
    const whole: ForcedChoices[] = [];
    for (const mode of [false, true]) {
      const parts = partsOf(totals, mode).filter((p) => withGroups || p.kind !== 'group');
      if (!parts.some((p) => p.kind === 'total')) continue;
      const run = forcedFor(lines, choices, parts);
      if (run === null) continue;
      if (run.open) return new Set();
      if (run.solutions > 0) whole.push(run);
    }
    if (whole.length > 0) return new Set(intersect(whole));
  }
  // Each part on its own.
  const out = new Set<number>();
  const codes = [...new Set(totals.taxGroups.flatMap((g) => (g.code === null ? [] : [g.code])))];
  for (const code of codes) {
    const runs: ForcedChoices[] = [];
    let open = false;
    for (const mode of [false, true]) {
      const parts = partsOf(totals, mode).filter((p) => p.kind === 'group' && p.code === code);
      const run = forcedFor(lines, choices, parts);
      if (run === null) continue;
      if (run.open) open = true;
      else if (run.solutions > 0) runs.push(run);
    }
    if (!open) for (const k of intersect(runs)) out.add(k);
  }
  const free = partsOf(totals, null);
  for (const kinds of [['coupons', 'savings'], ['items']]) {
    const run = forcedFor(
      lines,
      choices,
      free.filter((p) => kinds.includes(p.kind)),
    );
    if (run !== null && !run.open && run.solutions > 0) for (const k of run.forced) out.add(k);
  }
  return out;
}

/** A line as the warnings name it: its name (or `no name`) and its amount. */
export function lineLabel(line: LayoutLine, exponent: number): string {
  const name = line.name === '' ? 'no name' : line.name;
  return `${name} ${formatDecimalMinor(line.lineMinor, exponent)}`;
}

/**
 * Checks the lines against the printed totals and repairs what the numbers settle. Every repair
 * is stated in a warning. Pure.
 */
export function checkReceiptLayout(
  input: readonly LayoutLine[],
  totals: LayoutTotals,
  options: LayoutCheckOptions,
): LayoutCheckResult {
  const exponent = currencyExponent(options.currency);
  const money = (minor: number): string => formatDecimalMinor(minor, exponent);
  const warnings: ReceiptLayoutWarning[] = [];
  let lines = linkLayoutCoupons(input);

  // 0. A code read as a character that looks like exactly one code of the tax table is that
  // code (`1` for `Z`, `R` for `A`). Before the amounts, so the sums of each code are right.
  const groups = taxGroupsOf(totals);
  const tableCodes = groups.map((g) => g.code);
  /** Warnings of step 0, with the line index before the repair. */
  const lookalikes: ReceiptLayoutWarning[] = [];
  if (groups.length > 0) {
    lines = lines.map((line, index) => {
      if (line.taxCode === null || tableCodes.includes(line.taxCode)) return line;
      const code = lookalikeCode(line.taxCode, tableCodes);
      if (code === null) return line;
      lookalikes.push({
        code: 'tax_code_repaired',
        message: `${lineLabel(line, exponent)}: the tax code was read as ${line.taxCode}; the tax table has ${code}, which looks like it.`,
        line: index,
        taxCode: code,
      });
      return { ...line, taxCode: code, taxCodeInferred: true };
    });
  }

  // 1. The line repair: doubtful lines and second readings, where the printed sums leave only
  // one way (`forcedChoices`).
  const choices: Choice[] = [];
  lines.forEach((line, index) => {
    if (line.speculative === true) choices.push({ kind: 'extra', index });
    else if (line.doubtful) choices.push({ kind: 'doubtful', index });
  });
  lines.forEach((line, index) => {
    if (line.altLineMinor !== null && !line.doubtful && line.speculative !== true) {
      choices.push({ kind: 'alt', index });
    }
  });
  const taken = settleChoices(lines, choices, totals);
  const repaired = apply(lines, choices, taken);
  // Index of each input line in the repaired list (dropped lines have none).
  const moved: (number | undefined)[] = [];
  {
    let at = 0;
    const dropped = new Set(
      choices
        .filter((c, k) =>
          c.kind === 'doubtful' ? taken.has(k) : c.kind === 'extra' && !taken.has(k),
        )
        .map((c) => c.index),
    );
    lines.forEach((_line, index) => {
      if (dropped.has(index)) return;
      moved[index] = at;
      at += 1;
    });
  }
  for (const w of lookalikes) {
    const at = w.line === undefined ? undefined : moved[w.line];
    const rest: ReceiptLayoutWarning = { ...w };
    delete (rest as { line?: number }).line;
    warnings.push(at === undefined ? rest : { ...rest, line: at });
  }
  choices.forEach((c, k) => {
    const take = taken.has(k);
    const line = lines[c.index] as LayoutLine;
    const at = moved[c.index];
    const where = at === undefined ? {} : { line: at };
    if (c.kind === 'extra') {
      if (take) {
        warnings.push({
          code: 'seam_line_split',
          message: `${lineLabel(line, exponent)}: read as one line where two photos meet, but the printed numbers agree only with it twice; it is listed twice. Check it.`,
          ...where,
          pages: [line.page],
        });
      }
    } else if (c.kind === 'doubtful') {
      warnings.push({
        code: take ? 'seam_line_dropped' : 'seam_line_kept',
        message: take
          ? `${lineLabel(line, exponent)}: seen in only one of two overlapping photos; dropped, because the printed numbers agree only without it.`
          : `${lineLabel(line, exponent)}: seen in only one of two overlapping photos; kept. Check it.`,
        ...where,
        pages: [line.page],
      });
    } else if (take && line.altLineMinor !== null) {
      warnings.push({
        code: 'line_amount_repaired',
        message: `${line.name === '' ? 'A line' : line.name}: read as ${money(line.lineMinor)} and as ${money(line.altLineMinor)}; only ${money(line.altLineMinor)} makes the printed numbers agree.`,
        ...where,
        expected: line.altLineMinor,
        actual: line.lineMinor,
        difference: line.altLineMinor - line.lineMinor,
      });
    }
  });
  lines = linkLayoutCoupons(repaired);

  // 2. The tax codes: a line with no code (or one the table does not name) gets the code that
  // the table settles, by the shared rule of the scan (`inferTaxCodes`, 04 section 3.11).
  if (groups.length > 0) {
    // A code the table does not name stays as read (the table row may be the misread part),
    // unless the table settles the line exactly.
    const known = new Set(groups.map((g) => g.code));
    const open = lines.flatMap((line, index) =>
      line.taxCode === null || !known.has(line.taxCode) ? [index] : [],
    );
    if (open.length > 0) {
      const mode = taxMode(lines, totals);
      const asTax = lines.map((line) => ({
        line_minor: line.lineMinor,
        tax_code: line.taxCode,
      }));
      const tries = (mode === null ? [false, true] : [mode]).map((m) =>
        inferTaxCodes(asTax, groups, m),
      );
      // With the mode unknown, a code counts only when both modes give it.
      const first = tries[0] as ReturnType<typeof inferTaxCodes>;
      const agreed = first.inferred.filter((i) =>
        tries.every((t) => t.inferred.includes(i) && t.codes[i] === first.codes[i]),
      );
      lines = lines.map((line, index) => {
        if (!agreed.includes(index)) return line;
        const code = first.codes[index] ?? null;
        warnings.push({
          code: 'tax_code_repaired',
          message: `${lineLabel(line, exponent)}: no tax code the table names was read; ${code ?? '?'} is the code that makes the tax table balance.`,
          line: index,
          ...(code === null ? {} : { taxCode: code }),
        });
        return { ...line, taxCode: code, taxCodeInferred: true };
      });
      for (const index of open) {
        if (agreed.includes(index) || lines[index]?.taxCode !== null) continue;
        warnings.push({
          code: 'tax_code_missing',
          message: `${lineLabel(lines[index] as LayoutLine, exponent)}: no tax code was read, and the tax table does not settle it. Choose it.`,
          line: index,
        });
      }
    }
  }

  // 3. The final checks, with exact numbers.
  const mode = taxMode(lines, totals);
  let checks: LayoutCheck[];
  if (mode === null) {
    // The mode is unknown: the checks of the mode that more of them pass, tax on top on a tie.
    const onTop = evaluate(lines, totals, false);
    const inside = evaluate(lines, totals, true);
    checks = okCount(onTop) >= okCount(inside) ? onTop : inside;
  } else checks = evaluate(lines, totals, mode);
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
        message: `${lineLabel(line, exponent)}: a coupon with no item above it.`,
        line: index,
      });
    }
  });
  return { lines, pricesIncludeTax: mode, checks, warnings };
}
