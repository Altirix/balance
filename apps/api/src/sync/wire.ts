import type { PushResult } from '@balance/schema';
import type { AppendResult } from '../db/event-store';

/** The schema `PushResult` plus `entity_version`, `server_ts` and `clock_ahead`. */
export type PushResultJson = Omit<PushResult, 'id'> & {
  id: string;
  entity_version: number | null;
  server_ts: string | null;
  clock_ahead: boolean;
};

/** A future `client_ts` is stored as sent, never refused (F6): order is `seq`; the flag warns. */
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
