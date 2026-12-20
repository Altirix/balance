import type { StoredEvent } from '@balance/schema';
import { project } from '../../src/projection/project';
import { revisionsOf } from '../../src/projection/rollback';
import type { EntityRecord, Revision } from '../../src/projection/state';

/** Every version of one entity from the log, oldest first (F08 activity log). */
export function entityHistory(
  events: readonly StoredEvent[],
  entityId: string,
): readonly Revision[] {
  return revisionsOf(project(events), entityId);
}

export function entityAtVersion(
  events: readonly StoredEvent[],
  entityId: string,
  version: number,
): EntityRecord | undefined {
  return entityHistory(events, entityId).find((r) => r.record.version === version)?.record;
}
