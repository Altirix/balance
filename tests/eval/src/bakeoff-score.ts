/**
 * Extra scores of the OCR bake-off (ocr-bakeoff.ts). Pure.
 *
 * `rawQuality` looks at the engine's text before the layout parser: how many truth amounts,
 * item numbers, and names appear anywhere in the text of the photos. It tells engine quality
 * from parser fit. `moneyFixes` counts the edits a member would make to the merged lines to get
 * the money right.
 */
import type { LayoutLine, OcrPage } from '@balance/receipt-reader';
import { nameKey, type TruthLine } from './receipt-truth';

export interface RawQuality {
  /** Truth lines whose amount (`8.99`) is a whole number in some OCR line. */
  amounts: number;
  amountsExpected: number;
  /** Truth lines whose item number is a whole number in some OCR line. */
  numbers: number;
  numbersExpected: number;
  /** Truth lines with a name whose letters and digits appear in some OCR line. */
  names: number;
  namesExpected: number;
  /** OCR lines read, all photos. */
  rows: number;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function rawQuality(pages: readonly OcrPage[], truth: readonly TruthLine[]): RawQuality {
  const texts = pages.flatMap((p) => p.lines.map((l) => l.text));
  const keys = texts.map(nameKey);
  const q: RawQuality = {
    amounts: 0,
    amountsExpected: truth.length,
    numbers: 0,
    numbersExpected: 0,
    names: 0,
    namesExpected: 0,
    rows: texts.length,
  };
  for (const t of truth) {
    const amount = new RegExp(
      `(?<![0-9.,])${escape((Math.abs(t.lineMinor) / 100).toFixed(2))}(?![0-9])`,
    );
    if (texts.some((x) => amount.test(x))) q.amounts += 1;
    if (t.itemNumber !== null) {
      q.numbersExpected += 1;
      const number = new RegExp(`(?<![0-9])${escape(t.itemNumber)}(?![0-9])`);
      if (texts.some((x) => number.test(x))) q.numbers += 1;
    }
    const name = nameKey(t.name);
    if (name.length >= 3) {
      q.namesExpected += 1;
      if (keys.some((k) => k.includes(name))) q.names += 1;
    }
  }
  return q;
}

export interface MoneyFixes {
  /** Truth lines the reader did not give: each to be typed in. */
  missing: number;
  /** Matched lines with a wrong line amount. */
  wrongAmount: number;
  /** Read lines with no truth line: each to be deleted. */
  extra: number;
  /** Matched coupons not linked to their item. */
  unlinkedCoupons: number;
  /** Sum of the above: the edits that change money. */
  total: number;
  /** Matched lines with a wrong tax code (reported apart: it moves tax, not the total). */
  wrongCode: number;
}

/** `map` is `alignToTruth(read, truth)`. */
export function moneyFixes(
  read: readonly LayoutLine[],
  truth: readonly TruthLine[],
  map: readonly number[],
): MoneyFixes {
  const matched = map.filter((k) => k >= 0).length;
  let wrongAmount = 0;
  let unlinkedCoupons = 0;
  let wrongCode = 0;
  read.forEach((line, i) => {
    const k = map[i] ?? -1;
    const t = truth[k];
    if (t === undefined) return;
    if (line.lineMinor !== t.lineMinor) wrongAmount += 1;
    if (line.taxCode !== t.taxCode) wrongCode += 1;
    if (t.lineMinor < 0) {
      const linked = line.discountOf === null ? -1 : (map[line.discountOf] ?? -1);
      if (linked !== (t.discountOf ?? -2)) unlinkedCoupons += 1;
    }
  });
  const missing = truth.length - matched;
  const extra = map.filter((k) => k < 0).length;
  return {
    missing,
    wrongAmount,
    extra,
    unlinkedCoupons,
    total: missing + wrongAmount + extra + unlinkedCoupons,
    wrongCode,
  };
}
