import type { Context } from 'hono';
import type { LimitsConfig } from '../config';
import {
  BATCH_TOO_LARGE_CODE,
  EVENT_ROW_OVERHEAD_BYTES,
  PAYLOAD_STORAGE_RATIO,
  QUOTA_EXCEEDED_CODE,
} from '@balance/schema';
import { errorBody } from '../http/errors';

export type GroupQuota = LimitsConfig['quota'];

export { BATCH_TOO_LARGE_CODE };

/**
 * Storage accounting (F18): a measured estimate of one event's disk use (within 25% in a real
 * Postgres test); it depends only on the event, so the counter never drifts. Groups counted before
 * this rule are not recounted.
 */
export type QuotaKind =
  'batch_bytes' | 'events' | 'members' | 'storage_bytes' | 'attachments' | 'attachment_bytes';

const QUOTA_MESSAGES: Record<QuotaKind, string> = {
  batch_bytes: 'This request is too large. Send fewer events at a time.',
  events: 'This group has reached its event limit.',
  members: 'This group has reached its member limit.',
  storage_bytes: 'This group has reached its storage limit.',
  attachments: 'This group has reached its limit of attachment files.',
  attachment_bytes: 'This group has reached its limit of attachment storage.',
};

export class QuotaExceededError extends Error {
  readonly kind: QuotaKind;
  constructor(kind: QuotaKind) {
    super(QUOTA_MESSAGES[kind]);
    this.name = 'QuotaExceededError';
    this.kind = kind;
  }
}

/** The push check and the tests share this, so the counter and stored rows stay equal. */
export function eventStorageBytes(payload: unknown): number {
  const [num, den] = PAYLOAD_STORAGE_RATIO;
  const json = Buffer.byteLength(JSON.stringify(payload), 'utf8');
  return Math.ceil((json * num) / den) + EVENT_ROW_OVERHEAD_BYTES;
}

export interface QuotaUsage {
  headSeq: number;
  storageBytes: number;
  membersBefore: number;
  membersAfter: number;
  newEvents: number;
  newBytes: number;
}

/** Under the group row lock; duplicates add nothing, so a stored push retries fine when full. */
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

export function checkBatchBytes(quota: GroupQuota, payloads: readonly unknown[]): void {
  let total = 0;
  for (const p of payloads) total += eventStorageBytes(p);
  if (total > quota.maxPushBatchBytes) throw new QuotaExceededError('batch_bytes');
}

export interface AttachmentUsage {
  files: number;
  bytes: number;
}

/** Under the group row lock, so two uploads cannot both pass on stale counts. */
export function checkAttachmentQuota(
  quota: Pick<GroupQuota, 'maxAttachmentsPerGroup' | 'maxAttachmentBytesPerGroup'>,
  usage: AttachmentUsage,
  newBytes: number,
): void {
  if (usage.files + 1 > quota.maxAttachmentsPerGroup) throw new QuotaExceededError('attachments');
  if (usage.bytes + newBytes > quota.maxAttachmentBytesPerGroup) {
    throw new QuotaExceededError('attachment_bytes');
  }
}

/** `batch_too_large`: split the request; `quota_exceeded`: the group is full. */
export function quotaResponse(c: Context, err: QuotaExceededError): Response {
  const code = err.kind === 'batch_bytes' ? BATCH_TOO_LARGE_CODE : QUOTA_EXCEEDED_CODE;
  return c.json(errorBody(code, QUOTA_MESSAGES[err.kind]), 413);
}
