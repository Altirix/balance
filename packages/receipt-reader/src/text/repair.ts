import { at } from '@balance/core';
/*
 * Which second readings the printed numbers force (D33). A line of a coded receipt may have two
 * readings of its amount (the line amount and the unit price disagree, or two photos disagree), and
 * a line seen in only one of two overlapping photos may be a copy.
 */

/** Most choices searched together. More than that and nothing is forced. */
export const MAX_REPAIR_CHOICES = 30;
const MAX_SOLUTIONS = 256;

/** The result of `forcedChoices`. */
export interface ForcedChoices {
  readonly solutions: number;
  readonly open: boolean;
  readonly forced: readonly number[];
}

/** The choices that every subset of `deltas` with the sum `target` takes. */
export function forcedChoices(
  deltas: readonly (readonly number[])[],
  target: readonly number[],
): ForcedChoices {
  const live = deltas.flatMap((d, k) => (d.some((x) => x !== 0) ? [k] : []));
  if (live.length > MAX_REPAIR_CHOICES) return { solutions: 0, open: true, forced: [] };
  const half = Math.floor(live.length / 2);
  const left = live.slice(0, half);
  const right = live.slice(half);
  // Meet in the middle: the sums of every subset of the left half, by their key.
  const table = new Map<string, number[]>();
  for (const { key, mask } of subsetSums(deltas, left, target.length)) {
    const list = table.get(key);
    if (list === undefined) table.set(key, [mask]);
    else list.push(mask);
  }
  const solutions: number[][] = [];
  for (const { total, mask } of subsetSums(deltas, right, target.length)) {
    const need = target.map((t, i) => t - (total[i] ?? 0)).join(',');
    for (const leftMask of table.get(need) ?? []) {
      solutions.push([...fromMask(left, leftMask), ...fromMask(right, mask)]);
      if (solutions.length > MAX_SOLUTIONS) {
        return { solutions: solutions.length, open: true, forced: [] };
      }
    }
  }
  if (solutions.length === 0) return { solutions: 0, open: false, forced: [] };
  const forced = at(solutions, 0).filter((k) => solutions.every((s) => s.includes(k)));
  return { solutions: solutions.length, open: false, forced: forced.sort((a, b) => a - b) };
}

function fromMask(ids: readonly number[], mask: number): number[] {
  return ids.filter((_k, b) => (mask & (1 << b)) !== 0);
}

function* subsetSums(
  deltas: readonly (readonly number[])[],
  ids: readonly number[],
  dims: number,
): Generator<{ key: string; total: readonly number[]; mask: number }> {
  const total = new Array<number>(dims).fill(0);
  for (let mask = 0; mask < 1 << ids.length; mask += 1) {
    total.fill(0);
    for (const k of fromMask(ids, mask)) {
      const d = at(deltas, k);
      for (let i = 0; i < dims; i += 1) total[i] = (total[i] ?? 0) + (d[i] ?? 0);
    }
    yield { key: total.join(','), total, mask };
  }
}
