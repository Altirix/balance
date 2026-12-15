import { distance, key, nameRatio } from '@balance/core';
import type { LayoutLine } from './layout-types';

/*
 * How alike two readings of a receipt line are (D33): the fields of the coded layout compared
 * one by one, with the OCR misreads of a long receipt in mind. Used to join photos (merge.ts),
 * and to pair the readings of one photo (fuse.ts). Pure.
 */

/** Similarity of two lines needed for a match. */
export const LINE_MATCH_MIN = 2.5;

/** The readings of the amount of a line: the amount, its second reading, quantity times unit. */
export function amountReadings(line: LayoutLine): number[] {
  const out = [line.lineMinor];
  if (line.altLineMinor !== null) out.push(line.altLineMinor);
  if (line.unitMinor !== null) {
    const product = line.unitMinor * line.quantity * (line.lineMinor < 0 ? -1 : 1);
    if (!out.includes(product)) out.push(product);
  }
  return out;
}

/** True when two amounts differ by one digit read wrong, added, or lost. */
function nearAmount(a: number, b: number): boolean {
  return distance(String(Math.abs(a)), String(Math.abs(b))) <= 1;
}

/** Similarity of two lines from two photos. A match needs `LINE_MATCH_MIN`. */
export function lineSimilarity(a: LayoutLine, b: LayoutLine): number {
  if (a.lineMinor < 0 !== b.lineMinor < 0) return -4;
  // Each field adds its evidence. A field that agrees is strong evidence of the same line; a
  // field that differs is weaker evidence against, since OCR misreads one field in several.
  let s = amountEvidence(a, b) + itemNumberEvidence(a.itemNumber, b.itemNumber);
  if (key(a.name).length >= 3 && key(b.name).length >= 3) s += nameEvidence(a.name, b.name);
  if (a.taxCode !== null && b.taxCode !== null) s += a.taxCode === b.taxCode ? 0.25 : -0.25;
  return s;
}

/** Evidence of the amounts: one reading the same, near, or none alike. */
function amountEvidence(a: LayoutLine, b: LayoutLine): number {
  const amounts = amountReadings(a);
  const others = amountReadings(b);
  if (amounts.some((x) => others.includes(x))) return 2;
  if (amounts.some((x) => others.some((y) => nearAmount(x, y)))) return 0.5;
  return -2;
}

/** Evidence of the item numbers, when both lines have one. */
function itemNumberEvidence(a: string | null, b: string | null): number {
  if (a === null || b === null) return 0;
  const d = distance(a, b);
  if (d === 0) return 2;
  if (d <= 1) return 1;
  // Two digits misread in a long number: no evidence either way.
  return d === 2 && Math.max(a.length, b.length) >= 6 ? 0 : -1.5;
}

function nameEvidence(a: string, b: string): number {
  const r = nameRatio(a, b);
  if (r >= 0.8) return 1.5;
  if (r >= 0.6) return 0.75;
  return r < 0.4 ? -1 : 0;
}
