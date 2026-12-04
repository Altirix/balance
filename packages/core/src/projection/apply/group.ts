import { isKnownTimeZone } from '@balance/schema';
import { ProjectionError } from '../errors';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { Draft } from '../draft';
import type { AppliedEventOf } from '../state';
import { current } from './common';

/** Group event types. */
export type GroupEvent = AppliedEventOf<'group.created' | 'group.updated'>;

/**
 * Throws `INVARIANT_VIOLATION` when the group time zone is not one this runtime's `Intl` knows
 * (F4). The schema checks this too, but a log written before that check, or events that skipped
 * parsing, must not put a zone in the state that makes every member's date helpers throw.
 */
function checkTimeZone(event: GroupEvent): void {
  if (!isKnownTimeZone(event.payload.time_zone)) {
    throw new ProjectionError('INVARIANT_VIOLATION', 'unknown group time zone', event.id);
  }
}

/** Applies `group.created` and `group.updated`. Rejects an unknown time zone. */
export function applyGroupEvent(state: Draft, event: GroupEvent): void {
  checkTimeZone(event);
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
