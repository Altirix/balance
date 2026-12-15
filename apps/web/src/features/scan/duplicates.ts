import { findRepeatedRuns, type RepeatLine } from '@balance/core';
import { parseAmountText } from '../expenses/money-input';
import type { ReviewState } from './review';

/*
 * The duplicate check of a reading. A long receipt read from several photos can list a stretch of
 * lines twice. Core finds runs of two or more lines that repeat an earlier run line for line
 * (`findRepeatedRuns`); one repeated line is not marked, as the same item is often bought twice.
 * The form flags each copy as read twice (scan/flags); nothing is removed without a tap. It works
 * the same for camera photos and photos from the gallery: it looks only at the lines.
 */

/** A run of lines that looks like a second copy of an earlier run. */
export interface DuplicateGroup {
  /** Stable id: the key of the first copied line. */
  readonly id: string;
  /** Keys of the earlier lines and of their copies, in order. */
  readonly firstKeys: readonly string[];
  readonly copyKeys: readonly string[];
  /** Positions (1-based) of the first line of each run, for the message. */
  readonly firstAt: number;
  readonly copyAt: number;
}

/** The runs of the review's lines that repeat an earlier run. */
export function duplicateGroups(state: ReviewState): DuplicateGroup[] {
  const lines = state.lines.map((line, i): RepeatLine => {
    const price = parseAmountText(line.price, state.currency);
    // A line with no amount matches nothing.
    if (!price.ok) return { name: `\u0000${i}`, amount: Number.NaN };
    return { name: line.name, amount: line.kind === 'discount' ? -price.amount : price.amount };
  });
  return findRepeatedRuns(lines).map((run) => {
    const keys = (from: number) => state.lines.slice(from, from + run.length).map((l) => l.key);
    const copyKeys = keys(run.copy);
    return {
      id: copyKeys[0] ?? String(run.copy),
      firstKeys: keys(run.first),
      copyKeys,
      firstAt: run.first + 1,
      copyAt: run.copy + 1,
    };
  });
}
