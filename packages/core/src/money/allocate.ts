import { MoneyError } from './errors';

/** True for a UTF-16 surrogate code unit (half of a code point above U+FFFF). */
function isSurrogate(unit: number): boolean {
  return unit >= 0xd800 && unit <= 0xdfff;
}

/** Code point order of two strings, the slow way: arrays of code points. */
function compareCodePoints(a: string, b: string): number {
  const aPoints = Array.from(a, (ch) => ch.codePointAt(0) as number);
  const bPoints = Array.from(b, (ch) => ch.codePointAt(0) as number);
  const length = Math.min(aPoints.length, bPoints.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (aPoints[i] as number) - (bPoints[i] as number);
    if (diff !== 0) return diff;
  }
  return aPoints.length - bPoints.length;
}

/**
 * Compares two member IDs byte-wise on their UTF-8 encoding (G5).
 * UTF-8 byte order equals Unicode code point order, so this compares code points.
 * Returns a negative number, 0, or a positive number.
 * Fast path (security review M5-13, U1): the first UTF-16 unit that differs decides when neither
 * unit is a surrogate, because a unit outside the surrogate range is a whole code point, and the
 * equal units before it are the same code points. UUIDs never hold a surrogate. Otherwise the
 * slow code point compare runs, so the order is exactly the same.
 */
export function compareMemberIds(a: string, b: string): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x === y) continue;
    if (isSurrogate(x) || isSurrogate(y)) return compareCodePoints(a, b);
    return x - y;
  }
  return a.length - b.length;
}

function invalid(message: string): MoneyError {
  return new MoneyError('ALLOCATE_INVALID', message);
}

/**
 * Splits `total` minor units into integer parts in proportion to `weights` (D10).
 * Largest remainder method: each part gets floor(T * w / W), then the leftover units go one each
 * to the largest remainders. Equal remainders: lower member ID first (G5).
 * A negative total gives the mirror of the positive result. Parts always sum to `total`.
 * Requirements: same length >= 1, unique member IDs, safe-integer weights >= 0 with sum > 0.
 * The result is in input order, so it does not depend on the order of the inputs for each member.
 */
export function allocate(
  total: number,
  members: readonly string[],
  weights: readonly number[],
): number[] {
  if (!Number.isSafeInteger(total)) {
    throw invalid(`total ${String(total)} is not a safe integer`);
  }
  if (members.length !== weights.length || members.length === 0) {
    throw invalid('members and weights must have the same length of at least 1');
  }
  if (new Set(members).size !== members.length) {
    throw invalid('member IDs must be unique');
  }
  let weightSum = 0n;
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) {
      throw invalid(`weight ${String(w)} is not a non-negative safe integer`);
    }
    weightSum += BigInt(w);
  }
  if (weightSum === 0n) {
    throw invalid('sum of weights must be greater than 0');
  }

  const negative = total < 0;
  const absTotal = BigInt(negative ? -total : total);
  const quotients: bigint[] = [];
  const remainders: bigint[] = [];
  let allocated = 0n;
  for (const w of weights) {
    const product = absTotal * BigInt(w);
    const q = product / weightSum;
    quotients.push(q);
    remainders.push(product % weightSum);
    allocated += q;
  }

  const leftover = Number(absTotal - allocated);
  if (leftover > 0) {
    // One sort of the indexes: larger remainder first, then lower member ID (G5). No leftover
    // (an even split) needs no order at all.
    const order = members.map((_, i) => i);
    order.sort((i, j) => {
      const ri = remainders[i] as bigint;
      const rj = remainders[j] as bigint;
      if (ri !== rj) return ri > rj ? -1 : 1;
      return compareMemberIds(members[i] as string, members[j] as string);
    });
    for (let k = 0; k < leftover; k += 1) {
      const index = order[k] as number;
      quotients[index] = (quotients[index] as bigint) + 1n;
    }
  }

  return quotients.map((q) => {
    const value = Number(q);
    return negative && value !== 0 ? -value : value;
  });
}
