import { findRepeatedRuns, type RepeatLine } from '@balance/core';
import { parseAmountText } from '../expenses/money-input';
import { evaluateReview, type ReviewContext, type ReviewLine, type ReviewState } from './review';

/*
 * The duplicate check of the review (02 Architecture 13.1, 04 Algorithms 3.14). A long receipt
 * read from several photos can list a stretch of lines twice. Core finds runs of two or more
 * lines that repeat an earlier run line for line (`findRepeatedRuns`); one repeated line is not
 * marked, as the same item is often bought twice. The review marks each copy and offers to
 * remove it, with the receipt's own facts (the printed total and item count) before and after,
 * so the member sees which list agrees. Nothing is removed without a tap. It works the same for
 * camera photos and photos from the gallery: it looks only at the lines.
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

/** The receipt's own facts about a list of lines. */
export interface ListFacts {
  /** The lines against the printed total: agree, differ, or no total to check. */
  readonly total: 'agrees' | 'differs' | 'none';
  /** Lines total minus printed total (minor units), when they differ. */
  readonly difference: number | null;
  /** Items on the list, and the printed count (null when none was read). */
  readonly items: number | null;
  readonly printedItems: number | null;
}

function repeatLine(line: ReviewLine, currency: string): RepeatLine | null {
  const price = parseAmountText(line.price, currency);
  if (!price.ok) return null;
  return {
    name: line.name,
    amount: line.kind === 'discount' ? -price.amount : price.amount,
  };
}

/** The runs of the review's lines that repeat an earlier run. */
export function duplicateGroups(state: ReviewState): DuplicateGroup[] {
  const lines = state.lines.map((l) => repeatLine(l, state.currency));
  // A line with no amount matches nothing.
  const usable: RepeatLine[] = lines.map((l, i) => l ?? { name: `\u0000${i}`, amount: Number.NaN });
  return findRepeatedRuns(usable).map((run) => {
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

/** The state without these lines. */
export function withoutLines(state: ReviewState, keys: readonly string[]): ReviewState {
  const gone = new Set(keys);
  return { ...state, lines: state.lines.filter((l) => !gone.has(l.key)) };
}

/** The facts of a list now, or null while the list cannot be checked (a field has a problem). */
export function listFacts(state: ReviewState, ctx: ReviewContext): ListFacts | null {
  const e = evaluateReview(state, ctx);
  if (e.totals === null) return null;
  const check = e.check;
  return {
    total:
      check === null || check.kind === 'no_stated_total'
        ? 'none'
        : check.kind === 'match'
          ? 'agrees'
          : 'differs',
    difference: check?.kind === 'mismatch' ? check.difference : null,
    items: e.totals.itemCount,
    printedItems: state.printedItemCount,
  };
}

/**
 * True when the facts back the list: the total agrees, and the item count where one was
 * printed. False when a fact disagrees. Null when there is no fact to judge by.
 */
export function factsAgree(facts: ListFacts | null): boolean | null {
  if (facts === null) return null;
  const parts: boolean[] = [];
  if (facts.total !== 'none') parts.push(facts.total === 'agrees');
  if (facts.printedItems !== null && facts.items !== null) {
    parts.push(facts.items === facts.printedItems);
  }
  return parts.length === 0 ? null : parts.every(Boolean);
}
