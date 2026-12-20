import { SEED_CATEGORIES, type ClientEvent } from '@balance/schema';
import type { LivePhoto, PreparedImport } from './backup-check';

/** Keys that hold an ID: only these are mapped, never a title or note that looks like an ID. */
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

const ID_LIST_KEYS: ReadonlySet<string> = new Set(['assignee_ids']);

/** The value with each ID replaced through `visit`; only strings under ID keys change. */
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

export function idsOf(event: ClientEvent): string[] {
  const found: string[] = [];
  mapIds(event, (id) => {
    found.push(id);
    return id;
  });
  return found;
}

/** Every ID of a prepared file mapped for group `groupId` (see `buildIdMap`); others stay. */
export function backupIdMap(
  prepared: PreparedImport,
  groupId: string,
  salt?: string,
): (id: string) => string {
  const events = [...prepared.create, ...prepared.replay];
  const ids = buildIdMap(
    [...events.flatMap(idsOf), ...prepared.photos.flatMap((p) => [p.id, p.eventId])],
    prepared.file.group.id,
    groupId,
    salt,
  );
  return (id) => ids.get(id) ?? id;
}

/** The file's photos with their IDs here; `sourceId` names the file in a backup zip. */
export function mapPhotos(
  prepared: PreparedImport,
  toHere: (id: string) => string,
  authorOf: (photo: LivePhoto) => string,
) {
  return prepared.photos.map((p) => ({
    sourceId: p.id,
    id: toHere(p.id),
    eventId: toHere(p.eventId),
    authorMemberId: authorOf(p),
    payload: { ...p.payload, owner_id: toHere(p.payload.owner_id) },
  }));
}

/** The new group, ready to send: the create request, then the replay after the group exists. */
export interface NewGroupPlan {
  readonly groupId: string;
  readonly creatorId: string;
  readonly create: readonly ClientEvent[];
  readonly replay: readonly ClientEvent[];
  /** Old member ID to new member ID. */
  readonly memberIds: ReadonlyMap<string, string>;
  readonly photos: ReturnType<typeof mapPhotos>;
}

/** Maps every ID of a prepared file to a new one for the new group. */
export function planNewGroup(prepared: PreparedImport, newGroupId: string): NewGroupPlan {
  const newId = backupIdMap(prepared, newGroupId);
  const mapEvent = (event: ClientEvent) => mapIds(event, newId);
  const members = [...prepared.create, ...prepared.replay]
    .filter((e) => e.type === 'member.added')
    .map((e) => e.entity_id);
  return {
    groupId: newGroupId,
    creatorId: newId(prepared.creatorId),
    create: prepared.create.map(mapEvent),
    replay: prepared.replay.map(mapEvent),
    memberIds: new Map(members.map((id) => [id, newId(id)])),
    photos: mapPhotos(prepared, newId, (p) => newId(p.authorMemberId)),
  };
}

/** A mapped ID keeps 48-bit time, version and variant, and gets 15 new hex digits after them. */
const MAPPED_ID_KEPT_LENGTH = 20;
const MAPPED_ID_TAIL_HEX_DIGITS = 15;
/** 50 of the 60 tail bits are hash, leaving room for the ranks of IDs that share a prefix. */
const MAPPED_ID_BASE_MASK = (1n << 50n) - 1n;
/** Prefix of the hashed text, so no other hash use shares the input. */
const ID_MAP_DOMAIN = 'balance-import-v1';

/** The default categories, which every group shares, keep their ID. */
const FIXED_IDS: ReadonlySet<string> = new Set(SEED_CATEGORIES.map((c) => c.entityId));

/** Two 32-bit words from a string: the public domain "cyrb128" mixer, not a security hash. */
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
 * - Deterministic, so a retry after a lost answer sends the same event IDs (server duplicates).
 * - Order keeping: `allocate` breaks ties by the lowest member ID (D10), and the server checks
 *   base amounts again.
 * - Still UUIDv7: IDs with one prefix get a hashed start value plus their rank in the last 60 bits.
 * - Seed categories keep their ID; the old group ID maps to the new one.
 * `salt` (default the new group ID) goes into the hash; a restore into a group passes its batch
 * ID, so a second restore of the same file gets IDs of its own.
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
