import type { Draft } from '../draft';
import { throwIfViolations } from '../errors';
import { validateMemberPeriods } from '../invariants';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, MemberRecord } from '../state';
import { current } from './common';

/** Member event types. */
export type MemberEvent = AppliedEventOf<
  | 'member.added'
  | 'member.updated'
  | 'member.period_changed'
  | 'member.archived'
  | 'member.restored'
>;

/** Applies member events. Archived members still accept changes; a member is never deleted. A restore clears the archive. */
export function applyMemberEvent(state: Draft, event: MemberEvent): void {
  if (event.type === 'member.added') {
    throwIfViolations(validateMemberPeriods(event.payload.periods), event.id);
    const record: MemberRecord = {
      ...createdMeta(event),
      data: event.payload,
      archived: false,
      archiveReason: null,
    };
    return putRecord(state, 'member', record, event.type);
  }
  const prev = current(state, 'member', event);
  const meta = touchedMeta(event);
  let record: MemberRecord;
  switch (event.type) {
    case 'member.updated':
      record = { ...prev, ...meta, data: { ...prev.data, ...event.payload } };
      break;
    case 'member.period_changed':
      throwIfViolations(validateMemberPeriods(event.payload.periods), event.id);
      record = { ...prev, ...meta, data: { ...prev.data, periods: event.payload.periods } };
      break;
    case 'member.archived':
      record = { ...prev, ...meta, archived: true, archiveReason: event.payload.reason };
      break;
    case 'member.restored':
      record = { ...prev, ...meta, archived: false, archiveReason: null };
      break;
  }
  return putRecord(state, 'member', record, event.type);
}
