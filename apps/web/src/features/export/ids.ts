import { DEFAULT_CATEGORIES } from '@balance/schema';
import {
  ID_MAP_DOMAIN,
  ID_MAP_MAX_ATTEMPTS,
  MAPPED_ID_RANDOM_HEX_DIGITS,
} from './constants';

/**
 * Four 32-bit words from a string: the public domain "cyrb128" mixer. It is not a security hash.
 * A mapped ID needs only a stable, well spread value; the map checks for a clash itself, and the
 * server stays the judge of every event.
 */
function mix(text: string): readonly [number, number, number, number] {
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
  const x = h2 ^ h3 ^ h4;
  return [(h1 ^ x) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
}

/** Fixed IDs that every group shares: the default categories. They keep their ID. */
const FIXED_IDS: ReadonlySet<string> = new Set(DEFAULT_CATEGORIES.map((c) => c.entityId));

/**
 * New ID for an old one, in the same UUIDv7 form. The 48-bit time part, the 12 bits after the
 * version digit, and the variant digit stay, so the new ID sorts by time like the old one. The
 * remaining 60 bits come from a hash of the new group ID and the old ID. The same file imported
 * into the same new group always gives the same IDs, so a retry sends the same events.
 */
export function deriveId(oldId: string, newGroupId: string, attempt = 0): string {
  const [a, b] = mix(`${ID_MAP_DOMAIN}:${attempt}:${newGroupId}:${oldId}`);
  const hex = (a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0')).slice(
    0,
    MAPPED_ID_RANDOM_HEX_DIGITS,
  );
  return (
    `${oldId.slice(0, 8)}-${oldId.slice(9, 13)}-${oldId.slice(14, 18)}-` +
    `${oldId.charAt(19)}${hex.slice(0, 3)}-${hex.slice(3, 15)}`
  );
}

/** Maps old IDs to new ones for one import. Every old ID gets one new ID, and no two share one. */
export class IdMap {
  private readonly forward = new Map<string, string>();
  private readonly taken = new Set<string>();

  constructor(
    private readonly newGroupId: string,
    oldGroupId: string,
  ) {
    this.forward.set(oldGroupId, newGroupId);
    this.taken.add(newGroupId);
  }

  /** New ID for an old one. A fixed default category ID maps to itself. */
  map(oldId: string): string {
    const known = this.forward.get(oldId);
    if (known !== undefined) return known;
    if (FIXED_IDS.has(oldId)) {
      this.forward.set(oldId, oldId);
      return oldId;
    }
    for (let attempt = 0; attempt < ID_MAP_MAX_ATTEMPTS; attempt += 1) {
      const candidate = deriveId(oldId, this.newGroupId, attempt);
      if (!this.taken.has(candidate) && candidate !== oldId) {
        this.taken.add(candidate);
        this.forward.set(oldId, candidate);
        return candidate;
      }
    }
    throw new Error('Could not map an ID');
  }

  /** Number of IDs mapped so far. */
  get size(): number {
    return this.forward.size;
  }
}
