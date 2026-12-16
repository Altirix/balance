import type { Draft } from '../draft';
import { throwIfViolations } from '../errors';
import { splitMemberIds, validateSplitInvariants } from '../invariants';
import { createdMeta, putRecord, touchedMeta } from '../records';
import type { AppliedEventOf, PresetRecord } from '../state';
import { current, rejectDeleted, requireMembers } from './common';

/** Preset event types. */
export type PresetEvent = AppliedEventOf<'preset.created' | 'preset.updated' | 'preset.deleted'>;

/** Applies preset events. An update to a deleted preset is rejected. */
export function applyPresetEvent(state: Draft, event: PresetEvent): void {
  switch (event.type) {
    case 'preset.created':
    case 'preset.updated': {
      const prev = event.type === 'preset.updated' ? current(state, 'preset', event) : undefined;
      if (prev !== undefined) rejectDeleted(prev.deleted, event);
      requireMembers(state, splitMemberIds(event.payload.split), event);
      throwIfViolations(validateSplitInvariants(event.payload.split), event.id);
      const record: PresetRecord =
        prev === undefined
          ? { ...createdMeta(event), data: event.payload, deleted: false }
          : { ...prev, ...touchedMeta(event), data: event.payload };
      return putRecord(state, 'preset', record, event.type);
    }
    case 'preset.deleted': {
      const prev = current(state, 'preset', event);
      return putRecord(
        state,
        'preset',
        { ...prev, ...touchedMeta(event), deleted: true },
        event.type,
      );
    }
  }
}
