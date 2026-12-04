import { z } from 'zod';
import { EventId } from './ids';
import { ClientEvent, StoredEvent } from './envelope';

/** Largest number of events in one push (02 Architecture section 7). */
export const MAX_PUSH_EVENTS = 200;

/** Largest length of the human-readable `reason` in a push result. */
export const MAX_PUSH_REASON_LENGTH = 500;

/** Largest pull page size. The architecture doc gives no limit; this is a chosen guard. */
export const MAX_PULL_LIMIT = 500;

/** Body of `POST /v1/groups/{id}/events`. */
export const PushRequest = z.strictObject({
  events: z.array(ClientEvent).min(1).max(MAX_PUSH_EVENTS),
});
/** Push request type. */
export type PushRequest = z.infer<typeof PushRequest>;

/**
 * Result status for one pushed event (02 Architecture section 7), plus `aborted`: the event is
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
 * `ProjectionError` in packages/core; the API adds `ID_REUSE`, `AUTHOR_NOT_MEMBER`,
 * `SYSTEM_AUTHOR`, and `ABORTED`.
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
  'INVARIANT_VIOLATION',
  'ID_REUSE',
  'AUTHOR_NOT_MEMBER',
  'SYSTEM_AUTHOR',
  'ABORTED',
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
  reason: z.string().max(MAX_PUSH_REASON_LENGTH).nullable(),
});
/** Push result type. */
export type PushResult = z.infer<typeof PushResult>;

/**
 * Response body of an accepted push (200): one result for each pushed event in order, each
 * `inserted` or `duplicate`, and the group head seq after the push.
 */
export const PushResponse = z.strictObject({
  results: z.array(PushResult),
  head_seq: z.int().min(0),
});
/** Push response type. */
export type PushResponse = z.infer<typeof PushResponse>;

/**
 * Error code of a rejected push or create (422): no new event was stored.
 */
export const EVENTS_REJECTED_CODE = 'events_rejected';

/**
 * Response body of a rejected push (422). Nothing new was stored. Each result is `duplicate`
 * (stored before), `id_reuse` or `invalid` (the failing events), or `aborted` (valid alone).
 */
export const PushRejectedResponse = z.strictObject({
  error: z.strictObject({ code: z.literal(EVENTS_REJECTED_CODE), message: z.string() }),
  results: z.array(PushResult),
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
  events: z.array(StoredEvent),
  next: z.int().min(0),
  has_more: z.boolean(),
  head_seq: z.int().min(0),
});
/** Pull response type. */
export type PullResponse = z.infer<typeof PullResponse>;
