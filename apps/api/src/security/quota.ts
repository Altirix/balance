import type { Context } from 'hono';
import type { LimitsConfig } from '../config';
import { errorBody } from '../http/errors';

/** Group quota limits from config/limits.json (D25). */
export type GroupQuota = LimitsConfig['quota'];

/** Error code of a push or create that the group quota refuses. */
export const QUOTA_EXCEEDED_CODE = 'quota_exceeded';

/** Fixed bytes counted for each stored event on top of its payload (envelope and row cost). */
export const EVENT_ROW_OVERHEAD_BYTES = 256;

/** Which limit a refused request hit. */
export type QuotaKind = 'batch_bytes' | 'events' | 'members' | 'storage_bytes';

/** Fixed client-facing text of each refusal. No request data is put in it. */
export const QUOTA_MESSAGES: Record<QuotaKind, string> = {
  batch_bytes: 'This push is too large.',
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
 * Bytes one event adds to `groups.storage_bytes`: its payload as compact JSON plus a fixed row
 * overhead. Both the push check and the tests use this one function, so the counter and the
 * stored rows stay equal.
 */
export function eventStorageBytes(payload: unknown): number {
  return Buffer.byteLength(JSON.stringify(payload), 'utf8') + EVENT_ROW_OVERHEAD_BYTES;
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

/** The 413 response for a refused request, with the uniform error body and fixed text. */
export function quotaResponse(c: Context, err: QuotaExceededError): Response {
  return c.json(errorBody(QUOTA_EXCEEDED_CODE, QUOTA_MESSAGES[err.kind]), 413);
}
