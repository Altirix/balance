import {
  currencyExponent,
  formatDecimalMinor,
  inferTaxCodes,
  type PrintedTaxGroup,
} from '@balance/core';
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

/**
 * The printed number the lines should add up to, for a tax mode. Tips and fees are not lines, and
 * a discount of the whole receipt is taken off the amount paid.
 */
function lineTarget(totals: LayoutTotals, included: boolean): number | null {
  const paid = totals.totalMinor ?? totals.paymentMinor;
  const extras = (totals.tipMinor ?? 0) + (totals.serviceMinor ?? 0) - (totals.discountMinor ?? 0);
  if (included) return paid === null ? null : paid - extras;
  // A subtotal is printed above the tip, the fees, and the receipt discount.
  if (totals.totalExclMinor !== null) return totals.totalExclMinor;
  if (paid !== null && totals.taxMinor !== null) return paid - totals.taxMinor - extras;
  let net = 0;
  for (const g of totals.taxGroups) {
    if (g.netMinor === null) return null;
    net += g.netMinor;
  }
  return totals.taxGroups.length > 0 ? net : null;
}

/** The rows of the tax table with a code, each code once, as `inferTaxCodes` takes them. */
function taxGroupsOf(totals: LayoutTotals): PrintedTaxGroup[] {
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
  /** A line that only looks like an item (see `looseLine`): kept unless the numbers rule it out. */
  | { readonly kind: 'loose'; readonly index: number }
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
    if (c.kind === 'doubtful' || c.kind === 'loose') drop.add(c.index);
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

function choiceDelta(
  lines: readonly LayoutLine[],
  choice: Choice,
  parts: readonly Part[],
): number[] {
  const line = lines[choice.index] as LayoutLine;
  return parts.map((part) => {
    const now = partOf(part, line, line.lineMinor);
    if (choice.kind === 'doubtful' || choice.kind === 'loose') return -now;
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
  // All sums; then all but the sums of the tax codes (a line whose code was not read is in none
  // of them).
  for (const withGroups of [true, false]) {
    const whole = wholeRuns(lines, choices, totals, withGroups);
    if (whole === 'open') return new Set();
    if (whole.length > 0) return new Set(intersectRuns(whole));
  }
  // Each part on its own.
  const out = new Set<number>();
  const codes = [...new Set(totals.taxGroups.flatMap((g) => (g.code === null ? [] : [g.code])))];
  for (const code of codes) for (const k of codeForced(lines, choices, totals, code)) out.add(k);
  for (const k of freeForced(lines, choices, totals)) out.add(k);
  return out;
}

/** The choices that the coupons and the item count force, each on their own. */
function freeForced(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  totals: LayoutTotals,
): number[] {
  const free = partsOf(totals, null);
  const out: number[] = [];
  for (const kinds of [['coupons', 'savings'], ['items']]) {
    const parts = free.filter((p) => kinds.includes(p.kind));
    const run = forcedFor(lines, choices, parts);
    if (run !== null && !run.open && run.solutions > 0) out.push(...run.forced);
  }
  return out;
}

/** The choices that every run forces; none when a run is open. */
function intersectRuns(runs: readonly ForcedChoices[]): number[] {
  const first = runs[0];
  if (first === undefined || runs.some((r) => r.open)) return [];
  return first.forced.filter((k) => runs.every((r) => r.forced.includes(k)));
}

/** The balancing runs of all the sums, in each tax mode that has a total; `open` stops all. */
function wholeRuns(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  totals: LayoutTotals,
  withGroups: boolean,
): ForcedChoices[] | 'open' {
  const whole: ForcedChoices[] = [];
  for (const mode of [false, true]) {
    const parts = partsOf(totals, mode).filter((p) => withGroups || p.kind !== 'group');
    if (!parts.some((p) => p.kind === 'total')) continue;
    const run = forcedFor(lines, choices, parts);
    if (run === null) continue;
    if (run.open) return 'open';
    if (run.solutions > 0) whole.push(run);
  }
  return whole;
}

/** The choices that the sum of one tax code forces in both modes. */
function codeForced(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  totals: LayoutTotals,
  code: string,
): number[] {
  const runs: ForcedChoices[] = [];
  for (const mode of [false, true]) {
    const parts = partsOf(totals, mode).filter((p) => p.kind === 'group' && p.code === code);
    const run = forcedFor(lines, choices, parts);
    if (run === null) continue;
    if (run.open) return [];
    if (run.solutions > 0) runs.push(run);
  }
  return intersectRuns(runs);
}

/** A line as the warnings name it: its name (or `no name`) and its amount. */
export function lineLabel(line: LayoutLine, exponent: number): string {
  const name = line.name === '' ? 'no name' : line.name;
  return `${name} ${formatDecimalMinor(line.lineMinor, exponent)}`;
}

/**
 * Step 0: a code read as a character that looks like exactly one code of the tax table is that
 * code (`1` for `Z`, `R` for `A`). Before the amounts, so the sums of each code are right. The
 * warnings carry the line index before the repair.
 */
function repairLookalikes(
  lines: readonly LayoutLine[],
  tableCodes: readonly string[],
  exponent: number,
): { lines: LayoutLine[]; lookalikes: ReceiptLayoutWarning[] } {
  const lookalikes: ReceiptLayoutWarning[] = [];
  const out = lines.map((line, index) => {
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
  return { lines: out, lookalikes };
}

/**
 * True when a line only looks like an item: a price with no name, or the receipt's own total or
 * payment read again as a line (`Amount 17.88` of the card slip, `MC 33.01`) next to other items.
 * Such a line stays unless the printed numbers agree only without it.
 */
function looseLine(line: LayoutLine, totals: LayoutTotals, items: number): boolean {
  if (line.lineMinor <= 0) return false;
  if (letterCount(line.name) === 0) return true;
  const printed = [totals.totalMinor, totals.paymentMinor];
  return items > 1 && printed.includes(line.lineMinor);
}

function letterCount(text: string): number {
  let n = 0;
  for (const ch of text) if (ch.toLowerCase() !== ch.toUpperCase()) n += 1;
  return n;
}

/** The open choices of the line repair: extra and doubtful lines, then second readings. */
function lineChoices(lines: readonly LayoutLine[]): Choice[] {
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
  return choices;
}

/** The loose lines (see `looseLine`) as choices. */
function looseChoices(lines: readonly LayoutLine[], totals: LayoutTotals): Choice[] {
  const items = lines.filter((l) => l.lineMinor > 0).length;
  return lines.flatMap((line, index): Choice[] =>
    looseLine(line, totals, items) ? [{ kind: 'loose', index }] : [],
  );
}

/** The names of the checks that pass, in each tax mode. */
function passing(lines: readonly LayoutLine[], totals: LayoutTotals): Set<string> {
  const out = new Set<string>();
  for (const mode of [false, true]) {
    for (const c of evaluate(lines, totals, mode)) {
      if (c.ok) out.add(`${String(mode)}:${c.name}:${c.taxCode ?? ''}`);
    }
  }
  return out;
}

/**
 * When the numbers force nothing (a line is misread somewhere), the doubtful and loose lines that
 * still cannot all be on the receipt: the lines add up to more than the printed total (in either
 * tax mode), and leaving them out, the last first, brings the sum to the total or under it with
 * no check that passed now failing. A copy of a line at a seam, or the total read as an item, is
 * the usual cause. When leaving them all out still overshoots, the cause is elsewhere: none goes.
 */
function overshootDrops(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  taken: ReadonlySet<number>,
  totals: LayoutTotals,
): number[] {
  const targets = [lineTarget(totals, false), lineTarget(totals, true)];
  const known = targets.filter((t): t is number => t !== null);
  if (known.length === 0) return [];
  const ceiling = Math.max(...known);
  const now = apply(lines, choices, taken);
  let sum = sumsOf(now).lineSum;
  if (sum <= ceiling) return [];
  const before = passing(now, totals);
  const drops: number[] = [];
  const open = choices
    .map((c, k) => ({ c, k }))
    .filter(({ c, k }) => (c.kind === 'doubtful' || c.kind === 'loose') && !taken.has(k))
    .reverse();
  for (const { c, k } of open) {
    if (sum <= ceiling) break;
    const amount = (lines[c.index] as LayoutLine).lineMinor;
    if (amount <= 0) continue;
    drops.push(k);
    sum -= amount;
  }
  if (sum > ceiling) return [];
  const after = passing(apply(lines, choices, new Set([...taken, ...drops])), totals);
  return [...before].every((name) => after.has(name)) ? drops : [];
}

/** Index of each input line in the repaired list (dropped lines have none). */
function movedIndexes(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  taken: ReadonlySet<number>,
): (number | undefined)[] {
  const moved: (number | undefined)[] = [];
  const dropped = new Set(
    choices
      .filter((c, k) =>
        c.kind === 'doubtful' || c.kind === 'loose'
          ? taken.has(k)
          : c.kind === 'extra' && !taken.has(k),
      )
      .map((c) => c.index),
  );
  let at = 0;
  lines.forEach((_line, index) => {
    if (dropped.has(index)) return;
    moved[index] = at;
    at += 1;
  });
  return moved;
}

/** The warning of one choice of the line repair, or null. */
function choiceWarning(
  c: Choice,
  take: boolean,
  line: LayoutLine,
  where: { line?: number },
  exponent: number,
  over = false,
): ReceiptLayoutWarning | null {
  const money = (minor: number): string => formatDecimalMinor(minor, exponent);
  const why = over
    ? 'with it the lines add up to more than the printed total'
    : 'the printed numbers agree only without it';
  if (c.kind === 'extra') {
    if (!take) return null;
    return {
      code: 'seam_line_split',
      message: `${lineLabel(line, exponent)}: read as one line where two photos meet, but the printed numbers agree only with it twice; it is listed twice. Check it.`,
      ...where,
      pages: [line.page],
    };
  }
  if (c.kind === 'loose') {
    if (!take) return null;
    return {
      code: 'line_not_item',
      message: `${lineLabel(line, exponent)}: ${line.name === '' ? 'a price with no name' : 'the amount of the total'}; left out, because ${why}.`,
      ...where,
      pages: [line.page],
    };
  }
  if (c.kind === 'doubtful') {
    return {
      code: take ? 'seam_line_dropped' : 'seam_line_kept',
      message: take
        ? `${lineLabel(line, exponent)}: seen in only one of two overlapping photos; dropped, because ${why}.`
        : `${lineLabel(line, exponent)}: seen in only one of two overlapping photos; kept. Check it.`,
      ...where,
      pages: [line.page],
    };
  }
  if (!take || line.altLineMinor === null) return null;
  return {
    code: 'line_amount_repaired',
    message: `${line.name === '' ? 'A line' : line.name}: read as ${money(line.lineMinor)} and as ${money(line.altLineMinor)}; only ${money(line.altLineMinor)} makes the printed numbers agree.`,
    ...where,
    expected: line.altLineMinor,
    actual: line.lineMinor,
    difference: line.altLineMinor - line.lineMinor,
  };
}

/**
 * Step 1: the line repair: doubtful lines and second readings, where the printed sums leave only
 * one way (`forcedChoices`). Warns of the lookalike codes of step 0 at their new index too.
 */
function repairLines(
  lines: readonly LayoutLine[],
  lookalikes: readonly ReceiptLayoutWarning[],
  totals: LayoutTotals,
  exponent: number,
  warnings: ReceiptLayoutWarning[],
): LayoutLine[] {
  // The seam copies and second readings first; the loose lines only on what that leaves, so a
  // price with no name never stands in for a misread amount.
  const first = repairPass(lines, lineChoices(lines), totals, exponent);
  const second = repairPass(first.lines, looseChoices(first.lines, totals), totals, exponent);
  for (const w of lookalikes) {
    const mid = w.line === undefined ? undefined : first.moved[w.line];
    const at = mid === undefined ? undefined : second.moved[mid];
    const rest: ReceiptLayoutWarning = { ...w };
    delete (rest as { line?: number }).line;
    warnings.push(at === undefined ? rest : { ...rest, line: at });
  }
  for (const w of first.warnings) {
    const at = w.line === undefined ? undefined : second.moved[w.line];
    const rest: ReceiptLayoutWarning = { ...w };
    delete (rest as { line?: number }).line;
    warnings.push(at === undefined ? rest : { ...rest, line: at });
  }
  warnings.push(...second.warnings);
  return linkLayoutCoupons(second.lines);
}

/** One round of the line repair: the choices the numbers force, then those an overshoot drops. */
function repairPass(
  lines: readonly LayoutLine[],
  choices: readonly Choice[],
  totals: LayoutTotals,
  exponent: number,
): { lines: LayoutLine[]; moved: (number | undefined)[]; warnings: ReceiptLayoutWarning[] } {
  const taken = settleChoices(lines, choices, totals);
  const over = new Set(overshootDrops(lines, choices, taken, totals));
  for (const k of over) taken.add(k);
  const moved = movedIndexes(lines, choices, taken);
  const warnings: ReceiptLayoutWarning[] = [];
  choices.forEach((c, k) => {
    const at = moved[c.index];
    const where = at === undefined ? {} : { line: at };
    const line = lines[c.index] as LayoutLine;
    const w = choiceWarning(c, taken.has(k), line, where, exponent, over.has(k));
    if (w !== null) warnings.push(w);
  });
  return { lines: apply(lines, choices, taken), moved, warnings };
}

/** The lines whose code the table settles, in either tax mode when the mode is unknown. */
function agreedCodes(
  lines: readonly LayoutLine[],
  groups: ReturnType<typeof taxGroupsOf>,
  totals: LayoutTotals,
): { agreed: number[]; codes: readonly (string | null)[] } {
  const mode = taxMode(lines, totals);
  const asTax = lines.map((line) => ({ line_minor: line.lineMinor, tax_code: line.taxCode }));
  const tries = (mode === null ? [false, true] : [mode]).map((m) =>
    inferTaxCodes(asTax, groups, m),
  );
  // With the mode unknown, a code counts only when both modes give it.
  const first = tries[0] as ReturnType<typeof inferTaxCodes>;
  const agreed = first.inferred.filter((i) =>
    tries.every((t) => t.inferred.includes(i) && t.codes[i] === first.codes[i]),
  );
  return { agreed, codes: first.codes };
}

/**
 * Step 2: the tax codes: a line with no code (or one the table does not name) gets the code that
 * the table settles, by the shared rule of the scan (`inferTaxCodes`, 04 section 3.11). A code
 * the table does not name stays as read (the table row may be the misread part), unless the table
 * settles the line exactly.
 */
function inferLineCodes(
  lines: LayoutLine[],
  groups: ReturnType<typeof taxGroupsOf>,
  totals: LayoutTotals,
  exponent: number,
  warnings: ReceiptLayoutWarning[],
): LayoutLine[] {
  const known = new Set(groups.map((g) => g.code));
  const open = lines.flatMap((line, index) =>
    line.taxCode === null || !known.has(line.taxCode) ? [index] : [],
  );
  if (open.length === 0) return lines;
  const { agreed, codes } = agreedCodes(lines, groups, totals);
  const out = lines.map((line, index) => {
    if (!agreed.includes(index)) return line;
    const code = codes[index] ?? null;
    warnings.push({
      code: 'tax_code_repaired',
      message: `${lineLabel(line, exponent)}: no tax code the table names was read; ${code ?? '?'} is the code that makes the tax table balance.`,
      line: index,
      ...(code === null ? {} : { taxCode: code }),
    });
    return { ...line, taxCode: code, taxCodeInferred: true };
  });
  for (const index of open) {
    if (agreed.includes(index) || out[index]?.taxCode !== null) continue;
    warnings.push({
      code: 'tax_code_missing',
      message: `${lineLabel(out[index] as LayoutLine, exponent)}: no tax code was read, and the tax table does not settle it. Choose it.`,
      line: index,
    });
  }
  return out;
}

function checkWarning(
  c: LayoutCheck,
  mode: boolean | null,
  exponent: number,
): ReceiptLayoutWarning {
  const money = (minor: number): string => formatDecimalMinor(minor, exponent);
  const diff = c.expected - c.actual;
  const base = { expected: c.expected, actual: c.actual, difference: diff };
  switch (c.name) {
    case 'items_sold':
      return {
        code: 'items_sold_mismatch',
        message: `${c.actual} items read, the receipt says ${c.expected} (${diff > 0 ? `${diff} missing` : `${-diff} too many`}). Coupons are not counted.`,
        ...base,
      };
    case 'total':
      return {
        code: 'total_mismatch',
        message: `The lines add up to ${money(c.actual)}, the receipt says ${money(c.expected)}${mode === false ? ' before tax' : ''} (difference ${money(diff)}).`,
        ...base,
      };
    case 'totals':
      return {
        code: 'totals_inconsistent',
        message: `Total before tax plus tax is ${money(c.actual)}, the printed total is ${money(c.expected)}.`,
        ...base,
      };
    case 'payment':
      return {
        code: 'payment_mismatch',
        message: `The payment of ${money(c.actual)} is not the printed total of ${money(c.expected)}.`,
        ...base,
      };
    case 'tax_group':
      return {
        code: 'tax_group_mismatch',
        message: `Lines with code ${c.taxCode ?? '?'} add up to ${money(c.actual)}, the tax table says ${money(c.expected)} (difference ${money(diff)}).`,
        ...(c.taxCode === undefined ? {} : { taxCode: c.taxCode }),
        ...base,
      };
    case 'coupon_count':
      return {
        code: 'coupon_count_mismatch',
        message: `${c.actual} coupons read, the receipt says ${c.expected}.`,
        ...base,
      };
    case 'savings':
      return {
        code: 'savings_mismatch',
        message: `The coupons add up to ${money(c.actual)}, the receipt says savings of ${money(c.expected)}.`,
        ...base,
      };
  }
}

/** Step 3: the final checks, with exact numbers, in the tax mode of the lines. */
function finalChecks(
  lines: readonly LayoutLine[],
  totals: LayoutTotals,
): { mode: boolean | null; checks: LayoutCheck[] } {
  const mode = taxMode(lines, totals);
  if (mode !== null) return { mode, checks: evaluate(lines, totals, mode) };
  // The mode is unknown: the checks of the mode that more of them pass, tax on top on a tie.
  const onTop = evaluate(lines, totals, false);
  const inside = evaluate(lines, totals, true);
  return { mode, checks: okCount(onTop) >= okCount(inside) ? onTop : inside };
}

function checkWarnings(
  lines: readonly LayoutLine[],
  totals: LayoutTotals,
  final: { mode: boolean | null; checks: readonly LayoutCheck[] },
  exponent: number,
  warnings: ReceiptLayoutWarning[],
): void {
  const { mode, checks } = final;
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
  for (const c of checks) if (!c.ok) warnings.push(checkWarning(c, mode, exponent));
  lines.forEach((line, index) => {
    if (line.lineMinor < 0 && line.discountOf === null) {
      warnings.push({
        code: 'coupon_unlinked',
        message: `${lineLabel(line, exponent)}: a coupon with no item above it.`,
        line: index,
      });
    }
  });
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
  const warnings: ReceiptLayoutWarning[] = [];
  const groups = taxGroupsOf(totals);
  const linked = linkLayoutCoupons(input);
  const step0 =
    groups.length > 0
      ? repairLookalikes(
          linked,
          groups.map((g) => g.code),
          exponent,
        )
      : { lines: linked, lookalikes: [] };
  let lines = repairLines(step0.lines, step0.lookalikes, totals, exponent, warnings);
  if (groups.length > 0) lines = inferLineCodes(lines, groups, totals, exponent, warnings);
  const final = finalChecks(lines, totals);
  checkWarnings(lines, totals, final, exponent, warnings);
  return { lines, pricesIncludeTax: final.mode, checks: final.checks, warnings };
}
