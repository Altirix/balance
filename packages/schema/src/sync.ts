import { z } from 'zod';
import { EventId } from './ids';
import { ClientEvent, StoredEvent } from './envelope';
import {
  MAX_ERROR_MESSAGE_LENGTH,
  MAX_PULL_LIMIT,
  MAX_PUSH_EVENTS,
  MAX_PUSH_REASON_LENGTH,
} from './limits';

/** Body of `POST /v1/groups/{id}/events`. */
export const PushRequest = z.strictObject({
  events: z.array(ClientEvent).max(MAX_PUSH_EVENTS, { abort: true }).min(1),
});
/** Push request type. */
export type PushRequest = z.infer<typeof PushRequest>;

/**
 * Result status for one pushed event (02 Architecture section 5.7), plus `aborted`: the event is
 * valid alone but was not stored because another event of the same push failed. A push is
 * atomic: either every new event is stored or none is.
 */
export const PushStatus = z.enum([
  'inserted',
  'duplicate',
  'id_reuse',
  'invalid',
  'quota',
  'aborted',
]);
/** Push status type. */
export type PushStatus = z.infer<typeof PushStatus>;

/**
 * Machine-readable reason of a failed or aborted push result. The projection codes come from
 * `ProjectionError` in packages/core (`BATCH_SIZE_LIMIT`: an import batch with more than
 * `MAX_IMPORT_BATCH_EVENTS` events); the API adds `ID_REUSE`, `AUTHOR_NOT_MEMBER`,
 * `SYSTEM_AUTHOR`, `ABORTED`, `ATTACHMENT_MISSING` (an `attachment.added` whose file the server
 * does not hold), `ATTACHMENT_LIMIT` (an `attachment.added` for an expense or settlement that
 * already holds `MAX_ATTACHMENTS_PER_OWNER` photos), `CATEGORY_LIMIT` (a `category.created`
 * for a group that already has `MAX_CUSTOM_CATEGORIES` categories that are not archived), `BATCH_OPEN_LIMIT` (the group has `quota.maxOpenBatchesPerGroup` open import
 * batches), `RATE_MISMATCH` (a provider rate that is not the rate of the server table),
 * `RATE_UNAVAILABLE` (a provider rate that the server table cannot give yet), and `DEMO_REFUSED`
 * (an event that the public demo group does not take: a photo, an import, or payment details).
 */
export const PUSH_ERROR_CODES = [
  'WRONG_GROUP',
  'GROUP_NOT_CREATED',
  'SEQ_GAP',
  'OPTIMISTIC_STATE',
  'UNKNOWN_ENTITY',
  'ENTITY_EXISTS',
  'ENTITY_DELETED',
  'VERSION_MISMATCH',
  'UNKNOWN_REFERENCE',
  'ROLLBACK_TARGET_INVALID',
  'BATCH_INVALID',
  'BATCH_SIZE_LIMIT',
  'INVARIANT_VIOLATION',
  'ID_REUSE',
  'AUTHOR_NOT_MEMBER',
  'SYSTEM_AUTHOR',
  'ABORTED',
  'ATTACHMENT_MISSING',
  'ATTACHMENT_LIMIT',
  'CATEGORY_LIMIT',
  'BATCH_OPEN_LIMIT',
  'RATE_MISMATCH',
  'RATE_UNAVAILABLE',
  'DEMO_REFUSED',
  'MEMBER_LOCKED',
] as const;
/** Push error code schema. */
export const PushErrorCode = z.enum(PUSH_ERROR_CODES);
/** Push error code type. */
export type PushErrorCode = z.infer<typeof PushErrorCode>;

/**
 * Result for one pushed event. `seq` is set for `inserted` and `duplicate`. `code` and `reason`
 * are set for `id_reuse`, `invalid`, and `aborted`, else null.
 */
export const PushResult = z.strictObject({
  id: EventId,
  status: PushStatus,
  seq: z.int().min(1).nullable(),
  conflict: z.boolean(),
  code: PushErrorCode.nullable(),
  reason: z.string().max(MAX_PUSH_REASON_LENGTH, { abort: true }).nullable(),
  /** Entity version after this event, for `inserted` and `duplicate`, else null. */
  entity_version: z.int().min(1).nullable(),
  /** Server time of storage, for `inserted` and `duplicate`, else null. */
  server_ts: z.iso.datetime().nullable(),
  /** True when the client timestamp is far ahead of the server clock. The event is stored. */
  clock_ahead: z.boolean(),
});
/** Push result type. */
export type PushResult = z.infer<typeof PushResult>;

/**
 * Response body of an accepted push (200): one result for each pushed event in order, each
 * `inserted` or `duplicate`, and the group head seq after the push.
 */
export const PushResponse = z.strictObject({
  results: z.array(PushResult).max(MAX_PUSH_EVENTS, { abort: true }),
  head_seq: z.int().min(0),
});
/** Push response type. */
export type PushResponse = z.infer<typeof PushResponse>;

/**
 * Error code of a rejected push or create (422): no new event was stored.
 */
export const EVENTS_REJECTED_CODE = 'events_rejected';

/** Error code (413) of a request that is too large by itself: send fewer events at once. */
export const BATCH_TOO_LARGE_CODE = 'batch_too_large';

/** Error code (413) of a push or create that the group quota refuses. Retrying does not help. */
export const QUOTA_EXCEEDED_CODE = 'quota_exceeded';

/** Error code (413) of a push or create that a full server refuses. Try again later. */
export const INSTANCE_FULL_CODE = 'instance_full';

/**
 * Error code (403) of a group create that this server does not allow: the operator made new
 * groups terminal only (`GROUP_CREATION=operator`). Retrying does not help.
 */
export const GROUP_CREATION_CLOSED_CODE = 'group_creation_closed';

/** Error code (422) of a request with a value the database cannot store. No event is stored. */
export const DATA_REJECTED_CODE = 'data_rejected';

/**
 * Response body of a rejected push (422). Nothing new was stored. Each result is `duplicate`
 * (stored before), `id_reuse` or `invalid` (the failing events), or `aborted` (valid alone).
 */
export const PushRejectedResponse = z.strictObject({
  error: z.strictObject({
    code: z.literal(EVENTS_REJECTED_CODE),
    message: z.string().max(MAX_ERROR_MESSAGE_LENGTH, { abort: true }),
  }),
  results: z.array(PushResult).max(MAX_PUSH_EVENTS, { abort: true }),
  head_seq: z.int().min(0),
});
/** Rejected push response type. */
export type PushRejectedResponse = z.infer<typeof PushRejectedResponse>;

/** Query of `GET /v1/groups/{id}/events?after=<seq>&limit=<n>`. Values arrive as strings. */
export const PullQuery = z.strictObject({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(MAX_PULL_LIMIT).default(MAX_PULL_LIMIT),
});
/** Pull query type. */
export type PullQuery = z.infer<typeof PullQuery>;

/**
 * Response body of a pull: events with `after < seq`, in seq order, at most `limit`.
 * `next` is the seq of the last event in the page, or `after` when the page is empty; pass it as
 * the next `after`. `has_more` is true when events after `next` existed at read time.
 * `head_seq` is the group head at read time. A pull never returns an event above it.
 */
export const PullResponse = z.strictObject({
  events: z.array(StoredEvent).max(MAX_PULL_LIMIT, { abort: true }),
  next: z.int().min(0),
  has_more: z.boolean(),
  head_seq: z.int().min(0),
});
/** Pull response type. */
export type PullResponse = z.infer<typeof PullResponse>;
