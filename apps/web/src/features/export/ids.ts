import { SEED_CATEGORIES } from '@balance/schema';
import {
  ID_MAP_DOMAIN,
  MAPPED_ID_BASE_BITS,
  MAPPED_ID_KEPT_LENGTH,
  MAPPED_ID_TAIL_HEX_DIGITS,
} from './constants';

/**
 * Two 32-bit words from a string: the public domain "cyrb128" mixer. It is not a security hash.
 * A mapped ID needs only a stable, well spread start value. The server checks every event.
 */
function mix(text: string): readonly [number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i += 1) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0];
}

/**
 * Fixed IDs that every group shares: the default categories and sub-categories. They keep their
 * ID.
 */
const FIXED_IDS: ReadonlySet<string> = new Set(SEED_CATEGORIES.map((c) => c.entityId));

const BASE_MASK = (1n << BigInt(MAPPED_ID_BASE_BITS)) - 1n;

/** Start value of the tails of one prefix, from the new group ID and the prefix. */
function tailBase(newGroupId: string, prefix: string): bigint {
  const [a, b] = mix(`${ID_MAP_DOMAIN}:${newGroupId}:${prefix}`);
  return ((BigInt(a) << 32n) | BigInt(b)) & BASE_MASK;
}

/** New IDs for a set of old IDs. Read it with `get`. */
export type IdMapping = ReadonlyMap<string, string>;

/**
 * Maps old IDs to new IDs of a new group. The result has these properties:
 *
 * - Deterministic: the same IDs and the same new group ID always give the same map, so a retry
 *   after a lost answer sends the same event IDs, and the server treats them as duplicates.
 * - Order keeping: the new IDs sort in the same order as the old ones. Core breaks ties of
 *   `allocate` by the lowest member ID (D10), so a changed order could change a base amount
 *   that the server checks again.
 * - Still UUIDv7: the 48-bit time, the version digit, the 12 bits after it, and the variant
 *   digit stay. Only the last 60 bits change. IDs with one prefix get a hashed start value plus
 *   their rank, which keeps their order and keeps them apart.
 * - Fixed IDs (the default categories) keep their value. The old group ID maps to the new one.
 */
export function buildIdMap(
  oldIds: Iterable<string>,
  oldGroupId: string,
  newGroupId: string,
): IdMapping {
  const map = new Map<string, string>([[oldGroupId, newGroupId]]);
  const distinct = [...new Set(oldIds)]
    .filter((id) => id !== oldGroupId && !FIXED_IDS.has(id))
    .sort();
  for (const fixed of oldIds) if (FIXED_IDS.has(fixed)) map.set(fixed, fixed);

  const used = new Set<string>([newGroupId]);
  let prefix = '';
  let base = 0n;
  let rank = 0n;
  for (const id of distinct) {
    const head = id.slice(0, MAPPED_ID_KEPT_LENGTH);
    if (head !== prefix) {
      prefix = head;
      base = tailBase(newGroupId, head);
      rank = 0n;
    }
    const tail = (base + rank).toString(16).padStart(MAPPED_ID_TAIL_HEX_DIGITS, '0');
    rank += 1n;
    const mapped = `${head}${tail.slice(0, 3)}-${tail.slice(3)}`;
    if (used.has(mapped) || FIXED_IDS.has(mapped)) throw new Error('ID map clash');
    used.add(mapped);
    map.set(id, mapped);
  }
  return map;
}
