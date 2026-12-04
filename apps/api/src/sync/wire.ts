import type { PushResult } from '@balance/schema';
import type { AppendResult } from '../db/event-store';

/** Wire shape of a push result. Event IDs come from validated client events. */
export type PushResultJson = Omit<PushResult, 'id'> & { id: string };

/** Maps a store result to the wire `PushResult` (drops the stored row). */
export function toPushResult(r: AppendResult): PushResultJson {
  return {
    id: r.id,
    status: r.status,
    seq: r.seq,
    conflict: r.conflict,
    code: r.code,
    reason: r.reason,
  };
}
