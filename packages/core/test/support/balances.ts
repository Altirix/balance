import fc from 'fast-check';
import { balanceVector, memberIds, type BalanceEntry } from './arbitraries';

/** Builds a balances map from entries, in the given order. */
export function balanceMap(entries: readonly BalanceEntry[]): Map<string, number> {
  return new Map(entries.map((e) => [e.id, e.balance]));
}

/** Builds a balances map from a plain object, for readable examples. */
export function balancesOf(values: Readonly<Record<string, number>>): Map<string, number> {
  return new Map(Object.entries(values));
}

/**
 * Zero-sum balances with small values (-6 to 6) for 1 to `maxMembers` members.
 * Small values make many accidental zero-sum subgroups, which is where exact beats greedy.
 */
export function smallZeroSumBalances(maxMembers: number): fc.Arbitrary<BalanceEntry[]> {
  return memberIds(1, maxMembers).chain((ids) =>
    fc
      .array(fc.integer({ min: -6, max: 6 }), {
        minLength: ids.length - 1,
        maxLength: ids.length - 1,
      })
      .map((head) => {
        const last = -head.reduce((a, b) => a + b, 0);
        return ids.map((id, i) => ({ id, balance: i < head.length ? (head[i] as number) : last }));
      }),
  );
}

/**
 * Zero-sum balances made of several zero-sum subgroups (each from `balanceVector`), shuffled.
 * Total members is 1 to `maxMembers`.
 */
export function groupedZeroSumBalances(maxMembers: number): fc.Arbitrary<BalanceEntry[]> {
  return memberIds(1, maxMembers).chain((ids) =>
    fc
      .array(fc.integer({ min: 1, max: 5 }), { minLength: ids.length, maxLength: ids.length })
      .chain((sizes) => {
        const parts: number[] = [];
        let left = ids.length;
        for (const s of sizes) {
          if (left === 0) break;
          const size = Math.min(s, left);
          parts.push(size);
          left -= size;
        }
        return fc
          .tuple(...parts.map((size) => balanceVector(size)))
          .map((vectors) => vectors.flat())
          .chain((values) => fc.shuffledSubarray(values, { minLength: values.length }))
          .map((values) => ids.map((id, i) => ({ id, balance: values[i] as number })));
      }),
  );
}

/** Every set partition of indices 0..n-1, as restricted growth strings (block of each index). */
export function* setPartitions(n: number): Generator<number[]> {
  const blocks = new Array<number>(n).fill(0);
  function* walk(i: number, used: number): Generator<number[]> {
    if (i === n) {
      yield [...blocks];
      return;
    }
    for (let b = 0; b <= used; b += 1) {
      blocks[i] = b;
      yield* walk(i + 1, b === used ? used + 1 : used);
    }
  }
  if (n === 0) {
    yield [];
    return;
  }
  yield* walk(0, 0);
}

/**
 * Reference for P18: the largest count of blocks over all set partitions of the values in
 * which every block sums to 0. Exhaustive, so only for small n (Bell(8) = 4140 partitions).
 */
export function bruteForceMaxZeroSumGroups(values: readonly number[]): number {
  let best = 0;
  for (const blocks of setPartitions(values.length)) {
    const count = Math.max(0, ...blocks) + (values.length === 0 ? 0 : 1);
    const sums = new Array<bigint>(count).fill(0n);
    blocks.forEach((b, i) => {
      sums[b] = (sums[b] as bigint) + BigInt(values[i] as number);
    });
    if (sums.every((s) => s === 0n) && count > best) best = count;
  }
  return best;
}
