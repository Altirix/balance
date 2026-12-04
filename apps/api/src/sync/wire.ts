import type { PushResult } from '@balance/schema';
import type { AppendResult } from '../db/event-store';

/**
 * Wire shape of a push result. Event IDs come from validated client events. The last three
 * fields are additions to `PushResult` in packages/schema (see the sync contract notes):
 * - `entity_version` and `server_ts` of the stored event, for `inserted` and `duplicate`, so a
 *   client can confirm its local copy without a pull. Null for every other status.
 * - `clock_ahead`: true when the event's `client_ts` is more than `sync.maxClientClockAheadSeconds`
 *   after its `server_ts`. The event is stored as it was sent.
 */
export type PushResultJson = Omit<PushResult, 'id'> & {
  id: string;
  entity_version: number | null;
  server_ts: string | null;
  clock_ahead: boolean;
};

/**
 * Maps a store result to the wire `PushResult` (drops the stored row). `maxClockAheadMs` is the
 * `clock_ahead` limit in milliseconds.
 *
 * Client clocks (F6): a client time far in the future is NOT refused. Clients have wrong clocks,
 * and an offline client legitimately sends old events. The server stores `client_ts` as sent.
 * That is safe because the log order is the server `seq`, never `client_ts`, and `server_ts` is
 * set by the server. `client_ts` is only a display hint of when the user acted. The flag lets
 * the client warn its user about a bad clock.
 */
export function toPushResult(r: AppendResult, maxClockAheadMs: number): PushResultJson {
  const row = r.event;
  return {
    id: r.id,
    status: r.status,
    seq: r.seq,
    conflict: r.conflict,
    code: r.code,
    reason: r.reason,
    entity_version: row?.entityVersion ?? null,
    server_ts: row?.serverTs.toISOString() ?? null,
    clock_ahead: row !== null && row.clientTs.getTime() - row.serverTs.getTime() > maxClockAheadMs,
  };
}
