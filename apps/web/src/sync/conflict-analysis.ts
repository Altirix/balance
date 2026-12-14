import {
  recordContent,
  revisionsOf,
  type EntityRecord,
  type FieldChange,
  type ProjectionState,
  type Revision,
  type RollbackTarget,
} from '@balance/core';
import type { StoredEvent } from '@balance/schema';

/**
 * What one conflict means for this device (D07, 05 User flows 3l).
 * - `lost`: this device made a change that the later change replaced. It gets the notice with
 *   both versions and "Restore other version".
 * - `won`: this device made the later change. It gets a short notice: its version is shown.
 * - `hidden`: this device edited an expense that another device had deleted first. The edit is
 *   stored, but the expense stays deleted (data model section 4).
 */
export type ConflictRole = 'lost' | 'won' | 'hidden';

/** Result of `analyzeConflict` for a conflict that needs a notice on this device. */
export interface ConflictAnalysis {
  role: ConflictRole;
  /** The version that the later change replaced: the other version. */
  replaced: EntityRecord;
  /** The entity as it is now. */
  current: EntityRecord;
  /**
   * Each field of the replaced version that the entity does not have now, and that the
   * replaced changes made. `before` is the value now; `after` is the value of the other version.
   */
  lost: FieldChange[];
  /** Member who made the later change (the author of the conflict event). */
  winnerMemberId: string | null;
  /** Member who made the last replaced change. */
  loserMemberId: string | null;
  /** Rollback target that brings the other version back, or null when there is none. */
  restoreTarget: RollbackTarget | null;
}

const RATE_CONFIRMATIONS: ReadonlySet<string> = new Set([
  'expense.rate_confirmed',
  'settlement.rate_confirmed',
]);

/**
 * Events that merge by rows and never replace another change, so they never make a notice (D07).
 * The server never sets their conflict flag; a flagged one would be a fault, not a
 * conflict, and is ignored here and when the pull stores the page.
 */
export const MERGING_EVENT_TYPES: ReadonlySet<string> = new Set(['expense.items_assigned']);

/** Status fields that hide an entity when true. */
const HIDING_FIELDS = ['deleted', 'removed', 'archived', 'cleared'] as const;

type Flat = Record<string, unknown>;

/** Data fields and status fields of a record in one flat map (meta fields left out). */
function flatten(record: EntityRecord | undefined): Flat {
  if (record === undefined) return {};
  const content = recordContent(record) as Record<string, unknown>;
  const { data, ...status } = content;
  return { ...((data ?? {}) as Flat), ...status };
}

/**
 * JSON with sorted keys and without `undefined` members, so equal values give equal text. Keys
 * in `omitTop` are left out of the top object.
 */
export function canonicalJson(value: unknown, omitTop: ReadonlySet<string> = new Set()): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => v !== undefined && !omitTop.has(k))
      .sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

function same(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function changedFields(from: Flat, to: Flat): string[] {
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
  return [...keys].filter((k) => !same(from[k], to[k]));
}

function revisionAt(revisions: readonly Revision[], version: number): Revision | undefined {
  return revisions.find((r) => r.record.version === version);
}

/**
 * The newest entity version that the author of `event` had from the server. The author saw
 * versions 1 to c from the server plus its own pending changes, so its base version is c plus
 * the number of its own stored changes after c. Every version after c that another device made
 * was unknown to the author: those are the replaced changes.
 */
function seenVersion(byVersion: ReadonlyMap<number, StoredEvent>, event: StoredEvent): number {
  let c = event.entity_version - 1;
  let own = 0;
  while (c > 0 && c + own > event.base_version) {
    if (byVersion.get(c)?.device_id === event.device_id) own += 1;
    c -= 1;
  }
  return c;
}

/**
 * The changes by other devices that this event replaced, oldest first, without rate
 * confirmations. Changes before the author's own last change were reported with that change's
 * conflict, so they are left out.
 */
function replacedEvents(entityEvents: readonly StoredEvent[], event: StoredEvent): StoredEvent[] {
  const byVersion = new Map<number, StoredEvent>();
  for (const e of entityEvents) {
    if (e.entity_id === event.entity_id && e.seq < event.seq) byVersion.set(e.entity_version, e);
  }
  const seen = seenVersion(byVersion, event);
  let from = seen;
  for (let v = seen + 1; v < event.entity_version; v++) {
    if (byVersion.get(v)?.device_id === event.device_id) from = v;
  }
  const others: StoredEvent[] = [];
  for (let v = from + 1; v < event.entity_version; v++) {
    const e = byVersion.get(v);
    if (e !== undefined && e.device_id !== event.device_id && !RATE_CONFIRMATIONS.has(e.type)) {
      others.push(e);
    }
  }
  return others;
}

type Revisions = ReturnType<typeof revisionsOf>;

/**
 * The fields that the replaced changes made and that differ now. A delete, removal, or archive
 * that won hides the whole other version, also fields it kept.
 */
function lostFields(
  others: readonly StoredEvent[],
  revisions: Revisions,
  other: Flat,
  now: Flat,
): ConflictAnalysis['lost'] {
  // Fields that the replaced changes made, without rate confirmations (D13).
  const made = new Set<string>();
  for (const e of others) {
    const after = revisionAt(revisions, e.entity_version)?.record;
    const before = revisionAt(revisions, e.entity_version - 1)?.record;
    for (const field of changedFields(flatten(before), flatten(after))) made.add(field);
  }
  const fields = [...made].filter((field) => !same(other[field], now[field]));
  for (const field of HIDING_FIELDS) {
    if (made.size > 0 && now[field] === true && other[field] === false && !made.has(field)) {
      fields.push(field);
    }
  }
  return fields.map((field) => ({ field, before: now[field], after: other[field] }));
}

/** This device won (it made the event), lost (it made a replaced change), or neither (null). */
function roleOf(
  deviceId: string | null,
  event: StoredEvent,
  others: readonly StoredEvent[],
): ConflictRole | null {
  if (deviceId === null) return null;
  if (deviceId === event.device_id) return 'won';
  return others.some((e) => e.device_id === deviceId) ? 'lost' : null;
}

/**
 * Decides the notice for one stored event with the conflict flag (D07), on this device.
 * Returns null when no notice is needed:
 * - the replaced changes are this author's own changes or rate confirmations (D13: a
 *   confirmation never makes a notice; the rate hook confirms the rate again), or changes that
 *   the conflict of the author's own earlier change already reported,
 * - nothing that the replaced changes made is missing now (the same change on both devices,
 *   or a later change brought it back),
 * - this device made neither change (the activity log shows both versions, F08-A5).
 * Last writer wins for the whole entity, so `lost` lists every field of the other version that
 * differs now, and a restore brings back the whole other version.
 */
export function analyzeConflict(
  state: ProjectionState,
  entityEvents: readonly StoredEvent[],
  event: StoredEvent,
  deviceId: string | null,
): ConflictAnalysis | null {
  if (
    !event.conflict ||
    RATE_CONFIRMATIONS.has(event.type) ||
    MERGING_EVENT_TYPES.has(event.type)
  ) {
    return null;
  }
  const revisions = revisionsOf(state, event.entity_id);
  const replaced = revisionAt(revisions, event.entity_version - 1);
  const current = revisions.at(-1);
  if (replaced === undefined || current === undefined) return null;

  const others = replacedEvents(entityEvents, event);
  if (others.length === 0) return null;
  const loser = others[others.length - 1] as StoredEvent;

  const now = flatten(current.record);
  const other = flatten(replaced.record);
  const base = {
    replaced: replaced.record,
    current: current.record,
    winnerMemberId: event.author_member_id,
    loserMemberId: loser.author_member_id,
  };

  // An edit that arrived after a delete: the fields changed, the expense stays deleted.
  if (event.type === 'expense.updated' && other['deleted'] === true) {
    if (deviceId !== event.device_id || now['deleted'] !== true) return null;
    return {
      ...base,
      role: 'hidden',
      lost: [{ field: 'deleted', before: true, after: false }],
      restoreTarget: null,
    };
  }

  const lost = lostFields(others, revisions, other, now);
  if (lost.length === 0) return null;
  const role = roleOf(deviceId, event, others);
  if (role === null) return null;

  const restoreTarget: RollbackTarget | null = replaced.direct
    ? {
        id: replaced.record.lastEventId,
        entity_type: event.entity_type,
        entity_id: event.entity_id,
      }
    : null;
  return { ...base, role, lost, restoreTarget };
}
