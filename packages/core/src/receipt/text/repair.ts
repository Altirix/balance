/*
 * Which second readings the printed numbers force (D33). A line of a coded receipt may have two
 * readings of its amount (the line amount and the unit price disagree, or two photos disagree),
 * and a line seen in only one of two overlapping photos may be a copy. Each such choice changes
 * a few sums by a known amount: the total, the lines of one tax code, the item count, the coupon
 * count, the savings. The receipt prints all of these.
 *
 * `forcedChoices` finds every set of choices that makes all the printed sums agree, and returns
 * the choices that every such set takes. A choice is only made when the numbers leave no other
 * way: when two different sets of choices both balance, only what they share is taken. So the
 * repair never picks one of several balancing answers.
 *
 * Meet in the middle: the choices are split in two halves, each half's sums are listed (2^15 at
 * most), and the halves are joined by a table of sums. Pure.
 */

/** Most choices searched together. More than that and nothing is forced. */
export const MAX_REPAIR_CHOICES = 30;
/** Most balancing sets listed. More than that and nothing is forced. */
const MAX_SOLUTIONS = 256;

/** The result of `forcedChoices`. */
export interface ForcedChoices {
  /** Count of balancing sets found (capped), 0 when none. */
  readonly solutions: number;
  /** True when too many sets balance or there are too many choices: nothing is forced. */
  readonly open: boolean;
  /** Indexes of the choices that every balancing set takes. */
  readonly forced: readonly number[];
}

/**
 * The choices that every subset of `deltas` with the sum `target` takes. `deltas[k]` is what
 * choice k adds to each sum; `target` is what the sums lack. Choices that change no sum are not
 * part of any answer.
 */
export function forcedChoices(
  deltas: readonly (readonly number[])[],
  target: readonly number[],
): ForcedChoices {
  const live = deltas.flatMap((d, k) => (d.some((x) => x !== 0) ? [k] : []));
  if (live.length > MAX_REPAIR_CHOICES) return { solutions: 0, open: true, forced: [] };
  const dims = target.length;
  const half = Math.floor(live.length / 2);
  const left = live.slice(0, half);
  const right = live.slice(half);
  const sums = (ids: readonly number[]): { key: string; mask: number }[] => {
    const out: { key: string; mask: number }[] = [];
    const total = new Array<number>(dims).fill(0);
    for (let mask = 0; mask < 1 << ids.length; mask += 1) {
      total.fill(0);
      for (let b = 0; b < ids.length; b += 1) {
        if ((mask & (1 << b)) === 0) continue;
        const d = deltas[ids[b] as number] as readonly number[];
        for (let i = 0; i < dims; i += 1) total[i] = (total[i] ?? 0) + (d[i] ?? 0);
      }
      out.push({ key: total.join(','), mask });
    }
    return out;
  };
  const table = new Map<string, number[]>();
  for (const { key, mask } of sums(left)) {
    const list = table.get(key);
    if (list === undefined) table.set(key, [mask]);
    else list.push(mask);
  }
  const solutions: number[][] = [];
  const total = new Array<number>(dims).fill(0);
  for (let mask = 0; mask < 1 << right.length; mask += 1) {
    total.fill(0);
    for (let b = 0; b < right.length; b += 1) {
      if ((mask & (1 << b)) === 0) continue;
      const d = deltas[right[b] as number] as readonly number[];
      for (let i = 0; i < dims; i += 1) total[i] = (total[i] ?? 0) + (d[i] ?? 0);
    }
    const need = target.map((t, i) => t - (total[i] ?? 0)).join(',');
    for (const leftMask of table.get(need) ?? []) {
      const set: number[] = [];
      left.forEach((k, b) => {
        if ((leftMask & (1 << b)) !== 0) set.push(k);
      });
      right.forEach((k, b) => {
        if ((mask & (1 << b)) !== 0) set.push(k);
      });
      solutions.push(set);
      if (solutions.length > MAX_SOLUTIONS)
        return { solutions: solutions.length, open: true, forced: [] };
    }
  }
  if (solutions.length === 0) return { solutions: 0, open: false, forced: [] };
  const forced = (solutions[0] as number[]).filter((k) => solutions.every((s) => s.includes(k)));
  return { solutions: solutions.length, open: false, forced: forced.sort((a, b) => a - b) };
}
