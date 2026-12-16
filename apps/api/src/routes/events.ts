import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  ClientEvent,
  EVENTS_REJECTED_CODE,
  MAX_PUSH_EVENTS,
  PullQuery,
  PushRequest,
} from '@balance/schema';
import {
  groupAuth,
  groupDeleted,
  pinRequired,
  unauthorized,
  type GroupAuthEnv,
} from '../auth/group-auth';
import { AccountRequiredError } from '../accounts/member-lock';
import { accountRequired } from '../auth/account-auth';
import type { Database } from '../db/client';
import {
  ABORTED_REASON,
  appendEvents,
  commitEventUnits,
  CommitWorkRefusedError,
  GroupNotFoundError,
  ReceiptWorkRefusedError,
  readEvents,
  toStoredEventJson,
} from '../db/event-store';
import {
  CredentialsChangedError,
  GrantRevokedError,
  GroupDeletedError,
} from '../db/group-security';
import { DEMO_REFUSED_REASON, demoRefusesEvent } from '../demo/refuse';
import { errorBody } from '../http/errors';
import { parseJsonBody, toIssues } from '../http/request';
import { InstanceFullError, instanceFullResponse, type InstanceGuard } from '../security/instance';
import { tooManyRequests, type RateLimits } from '../security/rate-limit';
import { QuotaExceededError, quotaResponse, type GroupQuota } from '../security/quota';
import type { RateQuoteDirectory } from '../sync/rate-check';
import type { RefusedCommits } from '../sync/refused-commits';
import type { GroupStateLoader } from '../sync/state-loader';
import { toPushResult, type PushResultJson } from '../sync/wire';

/** Path of the event log of one group, under the API prefix. */
const EVENTS_PATH = '/groups/:id/events';

/** Fixed reason of a pushed event that does not match the event schema. No request data in it. */
const SCHEMA_INVALID_REASON = 'Event does not match the event schema';

/** The envelope of a push before its events are checked one by one. */
const PushEnvelope = z.strictObject({
  events: z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_PUSH_EVENTS),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Options of `eventRoutes`. */
export interface EventRoutesOptions {
  /** `client_ts` ahead of `server_ts` by more than this many milliseconds sets `clock_ahead`. */
  maxClockAheadMs: number;
  /** Instance-wide caps. */
  instance: InstanceGuard;
  /** Called after a push stored new events, with the new head (live update streams). */
  onAppended?: (groupId: string, headSeq: number) => void;
  /** Refused import commits of this process (M4 security review, T1). */
  refusedCommits?: RefusedCommits;
  /** Currencies the rate table ever held (M4 review, T5). */
  rateQuotes?: RateQuoteDirectory;
  /** Most rate table window reads for one push (`sync.maxRateLookupsPerPush`). */
  maxRateLookups?: number;
  /** Group quota of the public demo group (D36, `demoQuota`). Left out: the group quota. */
  demoQuota?: GroupQuota;
}

/** Result of checking the events of a push one by one. */
type EventCheck =
  | { kind: 'ok'; events: ClientEvent[] }
  | { kind: 'per_event'; results: PushResultJson[] }
  | { kind: 'unusable' };

/**
 * Checks each event of a push alone, once, when the envelope is well formed. When some event
 * does not match the schema, returns a result for every event: `invalid` for the bad ones and
 * `aborted` for the rest (a push is atomic). Answering per event needs a usable `id` on every
 * event; without that the result is `unusable` and the caller sends a plain 400.
 */
function checkEvents(rawEvents: Record<string, unknown>[]): EventCheck {
  const parsed: ClientEvent[] = [];
  const ids: string[] = [];
  const bad = new Set<number>();
  for (const [i, raw] of rawEvents.entries()) {
    const id = raw.id;
    const result = ClientEvent.safeParse(raw);
    if (result.success) parsed.push(result.data);
    else bad.add(i);
    if (typeof id !== 'string' || !UUID.test(id)) {
      if (!result.success) return { kind: 'unusable' };
      ids.push(result.data.id);
    } else ids.push(id);
  }
  if (bad.size === 0) return { kind: 'ok', events: parsed };
  const results = ids.map((id, i) => ({
    id,
    status: bad.has(i) ? 'invalid' : 'aborted',
    seq: null,
    conflict: false,
    code: bad.has(i) ? 'INVARIANT_VIOLATION' : 'ABORTED',
    reason: bad.has(i) ? SCHEMA_INVALID_REASON : ABORTED_REASON,
    entity_version: null,
    server_ts: null,
    clock_ahead: false,
  })) as PushResultJson[];
  return { kind: 'per_event', results };
}

/**
 * Per-event results of a push to the demo group (D36) when some event is one that the demo group
 * refuses (`demoRefusesEvent`): `invalid` with `DEMO_REFUSED` for those, `aborted` for the rest.
 * Null when the demo group takes every event.
 */
function demoRefusals(events: readonly ClientEvent[]): PushResultJson[] | null {
  if (!events.some(demoRefusesEvent)) return null;
  return events.map((e) => {
    const refused = demoRefusesEvent(e);
    return {
      id: e.id,
      status: refused ? 'invalid' : 'aborted',
      seq: null,
      conflict: false,
      code: refused ? 'DEMO_REFUSED' : 'ABORTED',
      reason: refused ? DEMO_REFUSED_REASON : ABORTED_REASON,
      entity_version: null,
      server_ts: null,
      clock_ahead: false,
    };
  }) as PushResultJson[];
}

/** The 422 answer of a push that stored nothing, with a result for every event. */
function rejectedPush(c: Context, results: readonly PushResultJson[], headSeq: number): Response {
  const body = {
    ...errorBody(EVENTS_REJECTED_CODE, 'No event was stored: some events are not valid.'),
    results,
    head_seq: headSeq,
  };
  return c.json(body, 422);
}

/**
 * Reads the events of a push body. One bad event must not hide the verdict on the others: when
 * the envelope is well formed, an event that fails the schema becomes a per-event `invalid`
 * result (422), not a 400. The demo group's refusals (D36) answer here too.
 */
async function readPushEvents(
  c: Context,
  group: { headSeq: number; demo: boolean },
): Promise<ClientEvent[] | Response> {
  const envelope = await parseJsonBody(c, PushEnvelope);
  if (!envelope.ok) return envelope.response;
  const checked = checkEvents(envelope.data.events);
  if (checked.kind === 'per_event') return rejectedPush(c, checked.results, group.headSeq);
  if (checked.kind === 'unusable') {
    // Some bad event has no usable ID, so no per-event answer is possible. Say what is wrong.
    const issues = PushRequest.safeParse(envelope.data);
    const body = errorBody(
      'invalid_request',
      'Request body is invalid.',
      issues.success ? undefined : toIssues(issues.error),
    );
    return c.json(body, 400);
  }
  // The public demo group refuses photos, imports, and payment details (D36).
  const refusals = group.demo ? demoRefusals(checked.events) : null;
  if (refusals !== null) return rejectedPush(c, refusals, group.headSeq);
  return checked.events;
}

/** The answer for an error of `appendEvents` that has one, else null. */
function appendErrorResponse(c: Context, err: unknown): Response | null {
  if (err instanceof CommitWorkRefusedError) return tooManyRequests(c, err.retryAfterSeconds);
  if (err instanceof ReceiptWorkRefusedError) return tooManyRequests(c, err.retryAfterSeconds);
  if (err instanceof QuotaExceededError) return quotaResponse(c, err);
  if (err instanceof InstanceFullError) return instanceFullResponse(c);
  // The group was deleted after auth (D27, O3): only a purge removes a group row.
  if (err instanceof GroupDeletedError || err instanceof GroupNotFoundError) {
    return groupDeleted(c);
  }
  // The link was rotated after auth: the token no longer opens the group.
  if (err instanceof CredentialsChangedError) return unauthorized(c);
  // A PIN change after auth revoked the grant of the request.
  if (err instanceof GrantRevokedError) return pinRequired(c);
  // The push writes as a member linked to an account, without its session (D52).
  if (err instanceof AccountRequiredError) return accountRequired(c);
  return null;
}

/** Units of the commits that were repeats of stored ones: they did no work. */
function repeatedCommitUnits(
  results: readonly { status: string }[],
  events: readonly ClientEvent[],
): number {
  return results.reduce((sum, r, i) => {
    const e = events[i];
    return r.status === 'duplicate' && e !== undefined ? sum + commitEventUnits(e) : sum;
  }, 0);
}

/**
 * Event routes under the API prefix, behind `groupAuth` (D06):
 * `POST /groups/:id/events` pushes up to `MAX_PUSH_EVENTS` events, atomic and idempotent;
 * `GET /groups/:id/events?after=&limit=` pulls one page of the log in seq order.
 * A token for another group, or a path ID that is not its group, gets the uniform 401.
 */
export function eventRoutes(
  db: Database,
  loader: GroupStateLoader,
  quota: GroupQuota,
  limits: Pick<
    RateLimits,
    | 'push'
    | 'pull'
    | 'chargeAuthFailure'
    | 'takeCommitWork'
    | 'refundCommitWork'
    | 'commitWorkCapacity'
    | 'takeReceiptWork'
  >,
  options: EventRoutesOptions,
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  routes.use(EVENTS_PATH, groupAuth(db, limits));
  const wire = (r: Parameters<typeof toPushResult>[0]) => toPushResult(r, options.maxClockAheadMs);

  routes.post(EVENTS_PATH, limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const events = await readPushEvents(c, group);
    if (events instanceof Response) return events;
    // Import commits apply every staged event of their batch (M4 review, T1). Their work is charged
    // to budgets of their own before any database work: the `event_count` of each commit. No
    // state is loaded for a push that the budgets refuse.
    const commitUnits = events.reduce((sum, e) => sum + commitEventUnits(e), 0);
    if (commitUnits > limits.commitWorkCapacity) {
      // More than one push may ever pay for: the client splits the push.
      return quotaResponse(c, new QuotaExceededError('batch_bytes'));
    }
    if (commitUnits > 0) {
      const paid = limits.takeCommitWork(c, group.id, commitUnits);
      if (!paid.allowed) return tooManyRequests(c, paid.retryAfterSeconds);
    }
    const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
    let outcome;
    try {
      // The credentials are checked again under the group row lock: the body may arrive after a
      // rotation or a PIN change that cut them off (PIN review, R2).
      outcome = await appendEvents(db, group.id, events, {
        loader,
        quota: group.demo ? (options.demoQuota ?? quota) : quota,
        instance: options.instance,
        refusedCommits: options.refusedCommits,
        rateQuotes: options.rateQuotes,
        maxRateLookups: options.maxRateLookups,
        caller: { kind: 'client', credentials: { tokenHash, grantHash }, accountSessionHash },
        commitWork: (units) => limits.takeCommitWork(c, group.id, units),
        receiptWork: (units) => limits.takeReceiptWork(c, group.id, units),
      });
    } catch (err) {
      const answer = appendErrorResponse(c, err);
      if (answer !== null) return answer;
      throw err;
    }
    // A repeat of a stored commit did no work: give its units back.
    const repeated = repeatedCommitUnits(outcome.results, events);
    if (repeated > 0) limits.refundCommitWork(c, group.id, repeated);
    const results = outcome.results.map(wire);
    if (!outcome.accepted) return rejectedPush(c, results, outcome.headSeq);
    if (outcome.results.some((r) => r.status === 'inserted')) {
      options.onAppended?.(group.id, outcome.headSeq);
    }
    return c.json({ results, head_seq: outcome.headSeq }, 200);
  });

  routes.get(EVENTS_PATH, limits.pull, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const query = PullQuery.safeParse(c.req.query());
    if (!query.success) {
      const body = errorBody('invalid_request', 'Query is invalid.', toIssues(query.error));
      return c.json(body, 400);
    }
    let page;
    try {
      page = await readEvents(db, group.id, query.data.after, query.data.limit);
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
  });

  return routes;
}
