import type { Context } from 'hono';
import type { LimitsConfig } from '../config';
import { errorBody } from '../http/errors';

/** Group quota limits from config/limits.json (D25). */
export type GroupQuota = LimitsConfig['quota'];

/** Error code (413) of a push or create that this group's quota refuses: events, members, bytes. */
export const QUOTA_EXCEEDED_CODE = 'quota_exceeded';

/** Error code (413) of a request that is too large by itself, whatever the group holds. */
export const BATCH_TOO_LARGE_CODE = 'batch_too_large';

/**
 * Storage accounting (F18). The counter is an estimate of the Postgres disk use of one event, row
 * and indexes together. It is measured, not exact: a test stores events in a real Postgres
 * engine and checks the estimate stays within 25 percent. jsonb takes about a third more bytes
 * than the compact JSON text, so the payload is counted at 4/3. The fixed part covers the tuple
 * header, about fifteen fixed columns, the payload hash, and the four index entries of an event.
 * The estimate depends only on the event, so the counter never drifts from the sum of the stored
 * events and never goes down. Groups made before this rule were counted with a lower fixed part
 * (256 bytes and the payload at 1) and are not recounted.
 */
export const EVENT_ROW_OVERHEAD_BYTES = 400;

/** Counted bytes of a payload: its compact JSON size times this ratio (numerator, denominator). */
export const PAYLOAD_STORAGE_RATIO = [4, 3] as const;

/** Which limit a refused request hit. */
export type QuotaKind = 'batch_bytes' | 'events' | 'members' | 'storage_bytes';

/** Fixed client-facing text of each refusal. No request data is put in it. */
export const QUOTA_MESSAGES: Record<QuotaKind, string> = {
  batch_bytes: 'This request is too large. Send fewer events at a time.',
  events: 'This group has reached its event limit.',
  members: 'This group has reached its member limit.',
  storage_bytes: 'This group has reached its storage limit.',
};

/** Thrown inside the append transaction, so the transaction rolls back and nothing is stored. */
export class QuotaExceededError extends Error {
  readonly kind: QuotaKind;
  constructor(kind: QuotaKind) {
    super(QUOTA_MESSAGES[kind]);
    this.name = 'QuotaExceededError';
    this.kind = kind;
  }
}

/**
 * Bytes one event adds to `groups.storage_bytes`: its payload as compact JSON, scaled to the
 * jsonb size, plus a fixed row overhead (see `EVENT_ROW_OVERHEAD_BYTES`). Both the push check
 * and the tests use this one function, so the counter and the stored rows stay equal.
 */
export function eventStorageBytes(payload: unknown): number {
  const [num, den] = PAYLOAD_STORAGE_RATIO;
  const json = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  return Math.ceil((json * num) / den) + EVENT_ROW_OVERHEAD_BYTES;
}

/** Group counters read under the group row lock, plus what the push adds. */
export interface QuotaUsage {
  headSeq: number;
  storageBytes: number;
  membersBefore: number;
  membersAfter: number;
  newEvents: number;
  newBytes: number;
}

/**
 * Checks a push against the quota. Run inside the append transaction after the group row is
 * locked, so two pushes cannot both pass on stale counters. Duplicates add nothing, so a retry
 * of a stored push still succeeds when the group is full.
 */
export function checkQuota(quota: GroupQuota, u: QuotaUsage): void {
  if (u.newEvents === 0) return;
  if (u.headSeq + u.newEvents > quota.maxEventsPerGroup) throw new QuotaExceededError('events');
  if (u.membersAfter > u.membersBefore && u.membersAfter > quota.maxMembersPerGroup) {
    throw new QuotaExceededError('members');
  }
  if (u.storageBytes + u.newBytes > quota.maxGroupStorageBytes) {
    throw new QuotaExceededError('storage_bytes');
  }
}

/** Checks the size of one request body's events before any database work. */
export function checkBatchBytes(quota: GroupQuota, payloads: readonly unknown[]): void {
  let total = 0;
  for (const p of payloads) total += eventStorageBytes(p);
  if (total > quota.maxPushBatchBytes) throw new QuotaExceededError('batch_bytes');
}

/**
 * Hook for the attachment storage quota (phase M3). Attachments will add their bytes to the same
 * `groups.storage_bytes` counter inside the upload transaction. Not wired yet: nothing calls it.
 */
export function reserveAttachmentBytes(request: { groupId: string; bytes: number }): never {
  void request;
  throw new Error('Attachment storage quota is part of phase M3');
}

/**
 * The 413 response for a refused request, with the uniform error body and fixed text. The code
 * tells the client what to do: `batch_too_large` means split the request, `quota_exceeded`
 * means this group is full.
 */
export function quotaResponse(c: Context, err: QuotaExceededError): Response {
  const code = err.kind === 'batch_bytes' ? BATCH_TOO_LARGE_CODE : QUOTA_EXCEEDED_CODE;
  return c.json(errorBody(code, QUOTA_MESSAGES[err.kind]), 413);
}
