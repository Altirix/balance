import type { ClientEvent } from '@balance/schema';
import { buildIdMap, type IdMapping } from './ids';
import type { PreparedImport } from './prepare';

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
]);

/** Keys that hold a list of IDs. */
const ID_LIST_KEYS: ReadonlySet<string> = new Set(['assignee_ids']);

/** Calls `visit` for every ID of a value and returns the value with each ID replaced. */
function walk(value: unknown, visit: (id: string) => string): unknown {
  if (Array.isArray(value)) return value.map((item) => walk(item, visit));
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    if (ID_KEYS.has(key) && typeof inner === 'string') out[key] = visit(inner);
    else if (ID_LIST_KEYS.has(key) && Array.isArray(inner)) {
      out[key] = inner.map((item) => (typeof item === 'string' ? visit(item) : item));
    } else out[key] = walk(inner, visit);
  }
  return out;
}

/** Every ID that an event holds, in the places where the schema keeps IDs. */
export function idsOf(event: ClientEvent): string[] {
  const found: string[] = [];
  walk(event, (id) => {
    found.push(id);
    return id;
  });
  return found;
}

/** One event with every ID replaced through `map`. */
export function mapEvent(event: ClientEvent, map: IdMapping): ClientEvent {
  return walk(event, (id) => map.get(id) ?? id) as ClientEvent;
}

/** The new group, ready to send. */
export interface ImportPlan {
  readonly groupId: string;
  readonly creatorId: string;
  /** Events of the create request. */
  readonly create: readonly ClientEvent[];
  /** Events that the sync engine pushes after the group exists, in log order. */
  readonly replay: readonly ClientEvent[];
  /** Old member ID to new member ID, for the screen and the tests. */
  readonly memberIds: ReadonlyMap<string, string>;
}

/**
 * Maps every ID of a prepared file to a new one for the new group. The mapping is
 * deterministic: the same file and the same new group ID always give the same events, so a
 * retry after a lost answer sends the same event IDs and the server treats them as duplicates.
 */
export function planImport(prepared: PreparedImport, newGroupId: string): ImportPlan {
  const all = [...prepared.create, ...prepared.replay];
  const ids = buildIdMap(
    all.flatMap((event) => idsOf(event)),
    prepared.file.group.id,
    newGroupId,
  );
  const create = prepared.create.map((e) => mapEvent(e, ids));
  const replay = prepared.replay.map((e) => mapEvent(e, ids));
  const memberIds = new Map<string, string>();
  for (const event of all) {
    if (event.type === 'member.added') {
      memberIds.set(event.entity_id, ids.get(event.entity_id) as string);
    }
  }
  return {
    groupId: newGroupId,
    creatorId: ids.get(prepared.creatorId) as string,
    create,
    replay,
    memberIds,
  };
}
