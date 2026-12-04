import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, ProjectionState } from '../state';
import { current } from './common';

/** Group event types. */
export type GroupEvent = AppliedEventOf<'group.created' | 'group.updated'>;

/** Applies `group.created` and `group.updated`. */
export function applyGroupEvent(state: ProjectionState, event: GroupEvent): ProjectionState {
  switch (event.type) {
    case 'group.created': {
      if (event.entity_id !== event.group_id) {
        throw new ProjectionError('WRONG_GROUP', 'group entity ID differs from group ID', event.id);
      }
      const next = putRecord(
        state,
        'group',
        { ...createdMeta(event), data: event.payload },
        event.type,
      );
      return { ...next, groupId: event.group_id };
    }
    case 'group.updated': {
      const prev = current(state, 'group', event);
      const data = { ...prev.data, ...event.payload };
      return putRecord(state, 'group', { ...prev, ...touchedMeta(event), data }, event.type);
    }
  }
}
