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
import { isRecord } from '../db/record';
import { isRateConfirmation } from './outbox';

/**
 * What one conflict means for this device (D07, 05 User flows 3l). `lost`: a change of this
 * device was replaced (notice with both versions and "Restore other version"). `won`: this device
 * made the later change. `hidden`: this device edited an expense another device had deleted
 * first; the edit is stored, the expense stays deleted.
 */
export type ConflictRole = 'lost' | 'won' | 'hidden';

/**
 * A conflict that needs a notice on this device. `replaced` is the other version. `lost`: each
 * field the replaced changes made that differs now (`before` now, `after` the other version).
 */
export interface ConflictAnalysis {
  role: ConflictRole;
  replaced: EntityRecord;
  current: EntityRecord;
  lost: FieldChange[];
  winnerMemberId: string | null;
  loserMemberId: string | null;
  restoreTarget: RollbackTarget | null;
}

/** Events that merge by rows never replace a change; a flagged one is a fault, not a conflict. */
export const MERGING_EVENT_TYPES: ReadonlySet<string> = new Set(['expense.items_assigned']);

const HIDING_FIELDS = ['deleted', 'removed', 'archived', 'cleared'] as const;

type Flat = Record<string, unknown>;

function flatten(record: EntityRecord | undefined): Flat {
  if (record === undefined) return {};
  const { data, ...status } = recordContent(record);
  return { ...data, ...status };
}

/** JSON with sorted keys and no `undefined` members: equal values give equal text. */
export function canonicalJson(value: unknown, omitTop: ReadonlySet<string> = new Set()): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  if (isRecord(value)) {
    const entries = Object.entries(value)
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
 * The newest version the author of `event` had from the server: its base version is that version
 * c plus its own stored changes after c. Versions after c by other devices were unknown to it.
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
 * confirmations. Ones before the author's own last change were reported with that conflict.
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
    if (e !== undefined && e.device_id !== event.device_id && !isRateConfirmation(e)) {
      others.push(e);
    }
  }
  return others;
}

type Revisions = ReturnType<typeof revisionsOf>;

/** A delete, removal or archive that won hides the whole other version, kept fields too. */
function lostFields(
  others: readonly StoredEvent[],
  revisions: Revisions,
  other: Flat,
  now: Flat,
): ConflictAnalysis['lost'] {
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
 * The notice for one flagged event on this device (D07), or null: when the replaced changes are
 * the author's own, rate confirmations (D13) or already reported; when nothing they made is
 * missing now; or when this device made neither change (the activity log shows both, F08-A5).
 */
export function analyzeConflict(
  state: ProjectionState,
  entityEvents: readonly StoredEvent[],
  event: StoredEvent,
  deviceId: string | null,
): ConflictAnalysis | null {
  if (!event.conflict || isRateConfirmation(event) || MERGING_EVENT_TYPES.has(event.type)) {
    return null;
  }
  const revisions = revisionsOf(state, event.entity_id);
  const replaced = revisionAt(revisions, event.entity_version - 1);
  const current = revisions.at(-1);
  if (replaced === undefined || current === undefined) return null;

  const others = replacedEvents(entityEvents, event);
  const loser = others.at(-1);
  if (loser === undefined) return null;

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
