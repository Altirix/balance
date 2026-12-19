import { z } from 'zod/mini';
import {
  ClientEvent,
  EVENTS_REJECTED_CODE,
  MAX_PUSH_EVENTS,
  PushRequest,
  type PullQuery,
  type PushErrorCode,
} from '@balance/schema';
import { groupDeleted } from '../auth/group-auth';
import {
  ABORTED_REASON,
  appendEvents,
  commitEventUnits,
  GroupNotFoundError,
  readEvents,
  toStoredEventJson,
} from '../db/event-store';
import { DEMO_REFUSED_REASON, demoRefusesEvent } from '../demo/refuse';
import { demoQuota } from '../demo/reset';
import { errorBody } from '../http/errors';
import { toIssues } from '../http/request';
import type { Api, ApiContext } from '../http/route';
import { QuotaExceededError, quotaResponse } from '../security/quota';
import { clientIpKey, tooManyRequests } from '../security/rate-limit';
import type { PushResultJson } from '../sync/wire';
import { wireResult } from './groups';

/*
 * Sync routes (D06, D08): push, pull, and the live update stream of one group.
 */

/** Fixed reason of a pushed event that does not match the event schema. No request data in it. */
const SCHEMA_INVALID_REASON = 'Event does not match the event schema';

/** The envelope of a push before its events are checked one by one. */
export const PushEnvelope = z.strictObject({
  events: z
    .array(z.record(z.string(), z.unknown()))
    .check(z.minLength(1), z.maxLength(MAX_PUSH_EVENTS)),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Results of a push that stores nothing: `invalid` with `code` and `reason` for each refused
 * event, `aborted` for the rest (a push is atomic).
 */
function refusedResults(
  ids: readonly string[],
  refused: readonly boolean[],
  code: PushErrorCode,
  reason: string,
): PushResultJson[] {
  return ids.map((id, i): PushResultJson => {
    const bad = refused[i] === true;
    return {
      id,
      status: bad ? 'invalid' : 'aborted',
      seq: null,
      conflict: false,
      code: bad ? code : 'ABORTED',
      reason: bad ? reason : ABORTED_REASON,
      entity_version: null,
      server_ts: null,
      clock_ahead: false,
    };
  });
}

/** The 422 answer of a push that stored nothing, with a result for every event. */
function rejectedPush(c: ApiContext, results: readonly PushResultJson[], headSeq: number) {
  const body = {
    ...errorBody(EVENTS_REJECTED_CODE, 'No event was stored: some events are not valid.'),
    results,
    head_seq: headSeq,
  };
  return c.json(body, 422);
}

/**
 * Checks the events of a push one by one. One bad event must not hide the verdict on the others:
 * an event that fails the schema becomes a per-event `invalid` result (422), not a 400. That
 * needs a usable `id` on every event; without one the answer is a plain 400. The public demo
 * group refuses photos, imports, and payment details here too (D36).
 */
function checkEvents(
  c: ApiContext,
  envelope: z.infer<typeof PushEnvelope>,
): ClientEvent[] | Response {
  const { headSeq, demo } = c.get('group');
  const parsed: ClientEvent[] = [];
  const ids: string[] = [];
  const bad: boolean[] = [];
  for (const raw of envelope.events) {
    const result = ClientEvent.safeParse(raw);
    if (result.success) parsed.push(result.data);
    bad.push(!result.success);
    if (typeof raw.id === 'string' && UUID.test(raw.id)) ids.push(raw.id);
    else if (result.success) ids.push(result.data.id);
    else {
      // Some bad event has no usable ID, so no per-event answer is possible. Say what is wrong.
      const issues = PushRequest.safeParse(envelope);
      const list = issues.success ? undefined : toIssues(issues.error);
      return c.json(errorBody('invalid_request', 'Request body is invalid.', list), 400);
    }
  }
  if (bad.includes(true)) {
    const results = refusedResults(ids, bad, 'INVARIANT_VIOLATION', SCHEMA_INVALID_REASON);
    return rejectedPush(c, results, headSeq);
  }
  if (demo && parsed.some(demoRefusesEvent)) {
    const refused = parsed.map(demoRefusesEvent);
    return rejectedPush(
      c,
      refusedResults(ids, refused, 'DEMO_REFUSED', DEMO_REFUSED_REASON),
      headSeq,
    );
  }
  return parsed;
}

/** `POST /groups/:id/events`: up to `MAX_PUSH_EVENTS` events, atomic and idempotent. */
export async function push(
  c: ApiContext,
  api: Api,
  envelope: z.infer<typeof PushEnvelope>,
): Promise<Response> {
  const group = c.get('group');
  const { rate } = api;
  const events = checkEvents(c, envelope);
  if (events instanceof Response) return events;
  // Import commits apply every staged event of their batch (M4 review, T1). Their work is charged
  // to budgets of their own before any database work: the `event_count` of each commit. No
  // state is loaded for a push that the budgets refuse.
  const commitUnits = events.reduce((sum, e) => sum + commitEventUnits(e), 0);
  if (commitUnits > rate.commitWorkCapacity) {
    // More than one push may ever pay for: the client splits the push.
    return quotaResponse(c, new QuotaExceededError('batch_bytes'));
  }
  if (commitUnits > 0) {
    const paid = rate.takeCommitWork(c, group.id, commitUnits);
    if (!paid.allowed) return tooManyRequests(c, paid.retryAfterSeconds);
  }
  const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
  // The credentials are checked again under the group row lock: the body may arrive after a
  // rotation or a PIN change that cut them off (PIN review, R2).
  const outcome = await appendEvents(api.db, group.id, events, {
    loader: api.loader,
    quota: group.demo ? demoQuota(api.limits) : api.limits.quota,
    instance: api.instance,
    refusedCommits: api.refusedCommits,
    rateQuotes: api.rateQuotes,
    maxRateLookups: api.limits.sync.maxRateLookupsPerPush,
    caller: { kind: 'client', credentials: { tokenHash, grantHash }, accountSessionHash },
    commitWork: (units) => rate.takeCommitWork(c, group.id, units),
    receiptWork: (units) => rate.takeReceiptWork(c, group.id, units),
  });
  // A repeat of a stored commit did no work: give its units back.
  const repeated = outcome.results.reduce((sum, r, i) => {
    const e = events[i];
    return r.status === 'duplicate' && e !== undefined ? sum + commitEventUnits(e) : sum;
  }, 0);
  if (repeated > 0) rate.refundCommitWork(c, group.id, repeated);
  const results = outcome.results.map(wireResult(api));
  if (!outcome.accepted) return rejectedPush(c, results, outcome.headSeq);
  if (outcome.results.some((r) => r.status === 'inserted')) {
    api.streams.appended(group.id, outcome.headSeq);
  }
  return c.json({ results, head_seq: outcome.headSeq }, 200);
}

/** `GET /groups/:id/events?after=&limit=`: one page of the log in seq order. */
export async function pull(c: ApiContext, api: Api, query: PullQuery): Promise<Response> {
  let page;
  try {
    page = await readEvents(api.db, c.get('group').id, query.after, query.limit);
  } catch (err) {
    if (err instanceof GroupNotFoundError) return groupDeleted(c);
    throw err;
  }
  return c.json({
    events: page.events.map(toStoredEventJson),
    next: page.next,
    has_more: page.hasMore,
    head_seq: page.headSeq,
  });
}

/**
 * `GET /groups/:id/stream`: Server-Sent Events of one group (D08). The token comes only from
 * `Authorization` and the grant only from `X-Pin-Grant`, never from the URL, so the client reads
 * the stream with `fetch`, not `EventSource`.
 *
 * | Block | When |
 * |---|---|
 * | `retry: <ms>` and `event: ready` with `heartbeat_seconds` | First |
 * | `event: head` with `{"seq": n}` | First, then each time the head moves |
 * | `:` comment | Every heartbeat |
 *
 * The stream never carries event data: the device pulls from its own cursor. Over the open
 * budget or a stream cap the answer is 429 with `Retry-After`; pulls are not affected. The open
 * budget and the stream caps key IPv6 by its `/56` (`clientIpKey`, S7): a home line with a /56
 * would otherwise hold 256 or more keys and could fill a group alone.
 */
export function stream(c: ApiContext, api: Api): Response {
  const group = c.get('group');
  const ipKey = clientIpKey(c, api.trustedProxyHops);
  const budget = api.streamOpens.take(ipKey);
  if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
  const { tokenHash, grantHash } = c.get('credentials');
  const opened = api.streams.open({
    groupId: group.id,
    ipKey,
    credentials: { tokenHash, grantHash },
    headSeq: group.headSeq,
    signal: c.req.raw.signal,
  });
  if (!opened.ok) {
    // A full process or a shutdown is not the client's fault: give the open token back. A full
    // group or IP cap keeps it used, so a client that retries at once spends its own budget and
    // cannot cause a token lookup for each try without a limit (S8).
    if (opened.reason === 'instance' || opened.reason === 'closing') api.streamOpens.refund(ipKey);
    return tooManyRequests(c, api.limits.stream.busyRetrySeconds);
  }
  c.header('Content-Type', 'text/event-stream; charset=utf-8');
  // `no-transform` keeps proxies from compressing (and so buffering) the stream.
  c.header('Cache-Control', 'no-store, no-transform');
  c.header('X-Accel-Buffering', 'no');
  return c.body(opened.body, 200);
}
