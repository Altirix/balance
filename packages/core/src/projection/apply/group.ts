import { isKnownTimeZone } from '@balance/schema';
import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { Draft } from '../draft';
import type { AppliedEventOf } from '../state';
import { current } from './common';

/** Group event types. */
export type GroupEvent = AppliedEventOf<'group.created' | 'group.updated'>;

/** Applies `group.created` and `group.updated`. */
export function applyGroupEvent(state: Draft, event: GroupEvent): void {
  switch (event.type) {
    case 'group.created': {
      if (event.entity_id !== event.group_id) {
        throw new ProjectionError('WRONG_GROUP', 'group entity ID differs from group ID', event.id);
      }
      putRecord(state, 'group', { ...createdMeta(event), data: event.payload }, event.type);
      state.setGroupId(event.group_id);
      return;
    }
    case 'group.updated': {
      const prev = current(state, 'group', event);
      const data = { ...prev.data, ...event.payload };
      return putRecord(state, 'group', { ...prev, ...touchedMeta(event), data }, event.type);
    }
  }
}
