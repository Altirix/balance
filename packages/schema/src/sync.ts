import { z } from 'zod';
import { EventId } from './ids';
import { ClientEvent, StoredEvent } from './envelope';

/** Largest number of events in one push (02 Architecture section 7). */
export const MAX_PUSH_EVENTS = 200;

/** Largest pull page size. The architecture doc gives no limit; this is a chosen guard. */
export const MAX_PULL_LIMIT = 1000;

/** Body of `POST /v1/events`. */
export const PushRequest = z.strictObject({
  events: z.array(ClientEvent).min(1).max(MAX_PUSH_EVENTS),
});
/** Push request type. */
export type PushRequest = z.infer<typeof PushRequest>;

/** Result status for one pushed event (02 Architecture section 7). */
export const PushStatus = z.enum(['inserted', 'duplicate', 'id_reuse', 'invalid', 'quota']);
/** Push status type. */
export type PushStatus = z.infer<typeof PushStatus>;

/** Result for one pushed event. `seq` is set for `inserted` and `duplicate`. */
export const PushResult = z.strictObject({
  id: EventId,
  status: PushStatus,
  seq: z.int().min(1).nullable(),
  conflict: z.boolean(),
  reason: z.string().max(500).nullable(),
});
/** Push result type. */
export type PushResult = z.infer<typeof PushResult>;

/** Response body of `POST /v1/events`, one result for each pushed event in order. */
export const PushResponse = z.strictObject({ results: z.array(PushResult) });
/** Push response type. */
export type PushResponse = z.infer<typeof PushResponse>;

/** Query of `GET /v1/events?after=<seq>&limit=<n>`. Values arrive as strings. */
export const PullQuery = z.strictObject({
  after: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(MAX_PULL_LIMIT).default(MAX_PULL_LIMIT),
});
/** Pull query type. */
export type PullQuery = z.infer<typeof PullQuery>;

/** Response body of `GET /v1/events`: one page and the next cursor. */
export const PullResponse = z.strictObject({
  events: z.array(StoredEvent),
  next: z.int().min(0),
  has_more: z.boolean(),
});
/** Pull response type. */
export type PullResponse = z.infer<typeof PullResponse>;
