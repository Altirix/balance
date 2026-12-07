import { key, nameRatio } from './text/similarity';

/*
 * Lines that look like a second copy of an earlier stretch of the same receipt (04 Algorithms
 * 3.14). A long receipt read from several photos can list a run of lines twice when the photos
 * were joined in the wrong place. A run of at least `REPEAT_MIN_RUN` lines that repeats an
 * earlier run, line for line (the same amount, and the same item number or a like name), is
 * such a copy. One repeated line is not: the same item is often bought twice. Nothing is removed
 * here: the review marks the copy and offers to remove it, with the totals before and after.
 * Pure.
 */

/** Fewest lines of a repeated run. */
export const REPEAT_MIN_RUN = 2;
/** Names at least this alike (0 to 1) are the same name. */
export const REPEAT_NAME_RATIO = 0.8;

/** What the check needs of a line. */
export interface RepeatLine {
  readonly name: string;
  /** The amount of the line in minor units, as printed (a coupon negative). */
  readonly amount: number;
  readonly itemNumber?: string | null;
}

/** A run of lines that repeats an earlier run. */
export interface RepeatedRun {
  /** Index of the first line of the earlier run. */
  readonly first: number;
  /** Index of the first line of the copy. */
  readonly copy: number;
  /** Lines in each run. */
  readonly length: number;
}

/** True when two lines read the same: the amount, and the item number or the name. */
export function sameLine(a: RepeatLine, b: RepeatLine): boolean {
  if (a.amount !== b.amount) return false;
  const na = a.itemNumber ?? null;
  const nb = b.itemNumber ?? null;
  if (na !== null && nb !== null) return na === nb;
  const ka = key(a.name);
  const kb = key(b.name);
  if (ka === '' || kb === '') return ka === kb;
  return nameRatio(a.name, b.name) >= REPEAT_NAME_RATIO;
}

/**
 * The runs of `lines` that repeat an earlier run, longest first, no two copies sharing a line
 * and no copy inside the run it repeats. Bounded: lines squared.
 */
export function findRepeatedRuns(
  lines: readonly RepeatLine[],
  minRun = REPEAT_MIN_RUN,
): RepeatedRun[] {
  const n = lines.length;
  const same: boolean[][] = lines.map((a, i) => lines.map((b, j) => j > i && sameLine(a, b)));
  const found: RepeatedRun[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      if (!(same[i]?.[j] ?? false)) continue;
      // Only from the start of a run.
      if (i > 0 && (same[i - 1]?.[j - 1] ?? false)) continue;
      let length = 1;
      while (j + length < n && i + length < j && (same[i + length]?.[j + length] ?? false)) {
        length += 1;
      }
      if (length >= minRun) found.push({ first: i, copy: j, length });
    }
  }
  found.sort((a, b) => b.length - a.length || a.copy - b.copy);
  const taken = new Array<boolean>(n).fill(false);
  const out: RepeatedRun[] = [];
  for (const run of found) {
    let free = true;
    for (let k = 0; k < run.length && free; k += 1) {
      free = !taken[run.copy + k] && !taken[run.first + k];
    }
    if (!free) continue;
    for (let k = 0; k < run.length; k += 1) taken[run.copy + k] = true;
    out.push(run);
  }
  return out.sort((a, b) => a.copy - b.copy);
}
