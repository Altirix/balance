import { Hono } from 'hono';
import { EVENTS_REJECTED_CODE, PullQuery, PushRequest } from '@balance/schema';
import { groupAuth, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import type { Database } from '../db/client';
import { appendEvents, GroupNotFoundError, readEvents, toStoredEventJson } from '../db/event-store';
import { errorBody } from '../http/errors';
import { parseJsonBody, toIssues } from '../http/request';
import type { RateLimits } from '../security/rate-limit';
import { QuotaExceededError, quotaResponse, type GroupQuota } from '../security/quota';
import type { GroupStateLoader } from '../sync/state-loader';
import { toPushResult } from '../sync/wire';

/** Path of the event log of one group, under the API prefix. */
export const EVENTS_PATH = '/groups/:id/events';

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
  limits: Pick<RateLimits, 'push' | 'pull'>,
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  routes.use(EVENTS_PATH, groupAuth(db));

  routes.post(EVENTS_PATH, limits.push, async (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const parsed = await parseJsonBody(c, PushRequest);
    if (!parsed.ok) return parsed.response;
    let outcome;
    try {
      outcome = await appendEvents(db, group.id, parsed.data.events, { loader, quota });
    } catch (err) {
      if (err instanceof QuotaExceededError) return quotaResponse(c, err);
      // The group was purged after auth: the token no longer opens a group.
      if (err instanceof GroupNotFoundError) return unauthorized(c);
      throw err;
    }
    const results = outcome.results.map(toPushResult);
    if (!outcome.accepted) {
      const body = {
        ...errorBody(EVENTS_REJECTED_CODE, 'No event was stored: some events are not valid.'),
        results,
        head_seq: outcome.headSeq,
      };
      return c.json(body, 422);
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
      if (err instanceof GroupNotFoundError) return unauthorized(c);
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
