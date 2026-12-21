import { at, key, nameRatio } from '@balance/core';
import type { LayoutLine } from './layout-types';
import { amountReadings } from './similarity';

/*
 * One printed line that several photos show, voted field by field: OCR misreads a different few
 * characters on each photo.
 */

function vote<T>(values: readonly { value: T; weight: number }[], same: (a: T, b: T) => boolean) {
  const tally: { value: T; count: number; weight: number }[] = [];
  for (const v of values) {
    const entry = tally.find((t) => same(t.value, v.value));
    if (entry === undefined) tally.push({ value: v.value, count: 1, weight: v.weight });
    else {
      entry.count += 1;
      entry.weight = Math.max(entry.weight, v.weight);
    }
  }
  tally.sort((a, b) => b.count - a.count || b.weight - a.weight);
  return tally;
}

function voteField<T extends string | number>(
  lines: readonly LayoutLine[],
  field: (l: LayoutLine) => T | null,
): ReturnType<typeof vote<T>> {
  return vote(
    lines.flatMap((l) => {
      const value = field(l);
      return value === null ? [] : [{ value, weight: l.confidence ?? 0 }];
    }),
    (a, b) => a === b,
  );
}

function medoidName(lines: readonly LayoutLine[], fallback: string): string {
  const names = lines.map((l) => l.name).filter((n) => key(n) !== '');
  let name = fallback;
  let bestScore = -1;
  for (const [i, n] of names.entries()) {
    let score = 0;
    for (const [j, m] of names.entries()) if (j !== i) score += nameRatio(n, m);
    if (score > bestScore || (score === bestScore && key(n).length > key(name).length)) {
      bestScore = score;
      name = n;
    }
  }
  return name;
}

/**
 * One line from several readings of it, field by field. The amount: every reading gives its line
 * amount and its quantity times unit price; the value given most often wins, the runner-up is the
 * second reading.
 */
export function voteLines(lines: readonly LayoutLine[]): LayoutLine {
  const first = lines[0];
  if (first === undefined) throw new Error('voteLines needs a line');
  if (lines.length === 1) return first;
  const weight = (l: LayoutLine): number => l.confidence ?? 0;
  const best = at(
    [...lines].sort((a, b) => weight(b) - weight(a)),
    0,
  );
  // The sign: a minus is lost more often than one is made up.
  const negatives = lines.filter((l) => l.lineMinor < 0).length;
  const negative = negatives * 2 >= lines.length;
  const amounts = vote(
    lines.flatMap((l) =>
      amountReadings(l).map((value, k) => ({
        value: Math.abs(value),
        // The printed line amount counts a little more than the product.
        weight: weight(l) + (k === 0 ? 0.5 : 0),
      })),
    ),
    (a, b) => a === b,
  );
  const top = at(amounts, 0);
  const second = amounts[1];
  const sign = negative ? -1 : 1;
  const lineMinor = sign * top.value;
  // A runner-up that only one reading gave, against a winner that several gave, is still kept:
  // the checks may need it.
  const altLineMinor =
    second !== undefined && second.value !== top.value ? sign * second.value : null;
  const numbers = voteField(lines, (l) => l.itemNumber);
  const codes = voteField(lines, (l) => l.taxCode);
  const quantities = voteField(lines, (l) => l.quantity);
  const units = voteField(lines, (l) => l.unitMinor);
  const name = medoidName(lines, best.name);
  return {
    ...best,
    name,
    itemNumber: numbers[0]?.value ?? null,
    quantity: quantities[0]?.value ?? best.quantity,
    unitMinor: units[0]?.value ?? null,
    lineMinor,
    altLineMinor,
    taxCode: codes[0]?.value ?? null,
    confidence: Math.max(...lines.map(weight)),
    // Line indexes belong to one reading, so they cannot be joined: those of the best reading.
    sourceLines: best.sourceLines,
    doubtful: lines.every((l) => l.doubtful),
    // The place of the best reading, else of any reading that has one.
    place: best.place ?? lines.find((l) => (l.place ?? null) !== null)?.place ?? null,
  };
}
