import { SEED_CATEGORIES, type ClientEvent } from '@balance/schema';
import type { LivePhoto, PreparedImport } from './restore';

/**
 * Keys that hold an ID, in an event envelope or in a payload. Only the value under one of these
 * keys is mapped, never a title, a note, or a name that happens to look like an ID.
 */
const ID_KEYS: ReadonlySet<string> = new Set([
  'id',
  'group_id',
  'entity_id',
  'author_member_id',
  'batch_id',
  'member_id',
  'from_member_id',
  'to_member_id',
  'payer_member_id',
  'category_id',
  'parent_id',
  'preset_id',
  'recurring_bill_id',
  'refund_of',
  'item_id',
  'owner_id',
  'target_event_id',
  'target_batch_id',
  'use_for',
]);

/** Keys that hold a list of IDs. */
const ID_LIST_KEYS: ReadonlySet<string> = new Set(['assignee_ids']);

/**
 * Returns the value with each ID replaced through `visit`. The shape stays the same: only strings
 * under ID keys change, and they stay strings, so the result has the type of the value.
 */
export function mapIds<T>(value: T, visit: (id: string) => string): T;
export function mapIds(value: unknown, visit: (id: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => mapIds(item, visit));
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value).map(
    ([key, inner]: [string, unknown]): [string, unknown] => {
      if (ID_KEYS.has(key) && typeof inner === 'string') return [key, visit(inner)];
      if (ID_LIST_KEYS.has(key) && Array.isArray(inner)) {
        return [key, inner.map((item: unknown) => (typeof item === 'string' ? visit(item) : item))];
      }
      return [key, mapIds(inner, visit)];
    },
  );
  return Object.fromEntries(entries);
}

/** Every ID that an event holds, in the places where the schema keeps IDs. */
export function idsOf(event: ClientEvent): string[] {
  const found: string[] = [];
  mapIds(event, (id) => {
    found.push(id);
    return id;
  });
  return found;
}

/** The new group, ready to send. */
export interface ImportPlan {
  readonly groupId: string;
  readonly creatorId: string;
  /** Events of the create request. */
  readonly create: readonly ClientEvent[];
  /** Events that the sync engine pushes after the group exists, in log order. */
  readonly replay: readonly ClientEvent[];
  /** Old member ID to new member ID. */
  readonly memberIds: ReadonlyMap<string, string>;
  /**
   * Photos of the file with their new IDs. `sourceId` is the attachment ID of the file, which
   * names its file in a backup zip. A restore from a zip uploads them after the replay.
   */
  readonly photos: readonly (LivePhoto & { readonly sourceId: string })[];
}

/** Maps every ID of a prepared file to a new one for the new group (see `buildIdMap`). */
export function planImport(prepared: PreparedImport, newGroupId: string): ImportPlan {
  const all = [...prepared.create, ...prepared.replay];
  const photoIds = prepared.photos.flatMap((p) => [p.id, p.eventId]);
  const ids = buildIdMap([...all.flatMap(idsOf), ...photoIds], prepared.file.group.id, newGroupId);
  const newId = (id: string) => ids.get(id) ?? id;
  const mapEvent = (event: ClientEvent) => mapIds(event, newId);
  const members = all.filter((e) => e.type === 'member.added').map((e) => e.entity_id);
  const photos = prepared.photos.map((p) => ({
    sourceId: p.id,
    id: newId(p.id),
    eventId: newId(p.eventId),
    authorMemberId: newId(p.authorMemberId),
    payload: { ...p.payload, owner_id: newId(p.payload.owner_id) },
  }));
  return {
    groupId: newGroupId,
    creatorId: newId(prepared.creatorId),
    create: prepared.create.map(mapEvent),
    replay: prepared.replay.map(mapEvent),
    memberIds: new Map(members.map((id) => [id, newId(id)])),
    photos,
  };
}

/** Length of the part of an ID that a mapped ID keeps: 48-bit time, version, and variant. */
const MAPPED_ID_KEPT_LENGTH = 20;

/** Hex digits of a mapped ID after the kept part: 3 after the variant, then 12. */
const MAPPED_ID_TAIL_HEX_DIGITS = 15;

/**
 * Bits of the hashed start of each tail. The tail has 60 bits, so 50 bits of hash leave 10 bits
 * of room for the ranks of the IDs that share one prefix.
 */
const MAPPED_ID_BASE_MASK = (1n << 50n) - 1n;

/** Prefix of the text that is hashed to map an ID, so no other hash use shares the input. */
const ID_MAP_DOMAIN = 'balance-import-v1';

/** The default categories, which every group shares. They keep their ID. */
const FIXED_IDS: ReadonlySet<string> = new Set(SEED_CATEGORIES.map((c) => c.entityId));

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
 * Maps old IDs to new IDs of a new group:
 *
 * - Deterministic: the same IDs and new group ID give the same map, so a retry after a lost answer
 *   sends the same event IDs, and the server treats them as duplicates.
 * - Order keeping: core breaks ties of `allocate` by the lowest member ID (D10), so a changed order
 *   could change a base amount that the server checks again.
 * - Still UUIDv7: only the last 60 bits change. IDs with one prefix get a hashed start value plus
 *   their rank, which keeps their order and keeps them apart.
 * - Fixed IDs keep their value. The old group ID maps to the new one.
 *
 * `salt` (default: the new group ID) goes into the hash. A restore into a group that exists
 * passes its batch ID, so a second restore of the same file gets IDs of its own.
 */
export function buildIdMap(
  oldIds: Iterable<string>,
  oldGroupId: string,
  newGroupId: string,
  salt: string = newGroupId,
): ReadonlyMap<string, string> {
  const map = new Map<string, string>([[oldGroupId, newGroupId]]);
  const used = new Set<string>([newGroupId]);
  const ranks = new Map<string, { base: bigint; next: bigint }>();
  for (const id of [...new Set(oldIds)].sort()) {
    if (FIXED_IDS.has(id)) map.set(id, id);
    if (id === oldGroupId || FIXED_IDS.has(id)) continue;
    const head = id.slice(0, MAPPED_ID_KEPT_LENGTH);
    let rank = ranks.get(head);
    if (rank === undefined) {
      const [a, b] = mix(`${ID_MAP_DOMAIN}:${salt}:${head}`);
      rank = { base: ((BigInt(a) << 32n) | BigInt(b)) & MAPPED_ID_BASE_MASK, next: 0n };
      ranks.set(head, rank);
    }
    const tail = (rank.base + rank.next).toString(16).padStart(MAPPED_ID_TAIL_HEX_DIGITS, '0');
    rank.next += 1n;
    const mapped = `${head}${tail.slice(0, 3)}-${tail.slice(3)}`;
    if (used.has(mapped) || FIXED_IDS.has(mapped)) throw new Error('ID map clash');
    used.add(mapped);
    map.set(id, mapped);
  }
  return map;
}
