import { ownEntry } from '../lookup';
import type { StoredEvent } from '@balance/schema';
import { project } from './project';
import type { EntityRecord, EntityRef, ProjectionState, RecordMeta, Revision } from './state';

/** Every version of one entity in a state, oldest first. */
export function revisionsOf(state: ProjectionState, entityId: string): readonly Revision[] {
  return ownEntry(state.history, entityId) ?? [];
}

/** Rebuilds every version of one entity from the log, oldest first (F08 activity log). */
export function entityHistory(
  events: readonly StoredEvent[],
  entityId: string,
): readonly Revision[] {
  return revisionsOf(project(events), entityId);
}

/** Rebuilds one entity at one version from the log. Undefined when the version does not exist. */
export function entityAtVersion(
  events: readonly StoredEvent[],
  entityId: string,
  version: number,
): EntityRecord | undefined {
  return entityHistory(events, entityId).find((r) => r.record.version === version)?.record;
}

const META_KEYS = [
  'id',
  'version',
  'lastSeq',
  'lastEventId',
  'conflict',
  'batchId',
] as const satisfies readonly (keyof RecordMeta)[];

/** Record without the meta fields: what a rollback restores and what a diff compares. */
export function recordContent(record: EntityRecord): Omit<EntityRecord, keyof RecordMeta> {
  const content = { ...record };
  for (const key of META_KEYS) Reflect.deleteProperty(content, key);
  return content;
}

/** Entities of a batch that changed after the commit. The UI lists them before a rollback. */
export function entitiesEditedAfterBatch(state: ProjectionState, batchId: string): EntityRef[] {
  const batch = ownEntry(state.batches, batchId);
  if (batch === undefined) return [];
  const committed = batch.committedSeq;
  return batch.entities.filter((ref) =>
    revisionsOf(state, ref.id).some((r) => r.direct && isAfter(r.record.lastSeq, committed)),
  );
}

function isAfter(seq: number | null, committed: number | null): boolean {
  if (seq === null) return true;
  return committed !== null && seq > committed;
}
