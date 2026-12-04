import { Hono } from 'hono';
import type { PushResult } from '@balance/schema';
import { groupAuth, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import { hashGroupToken, newGroupToken } from '../auth/token';
import type { Database } from '../db/client';
import {
  createGroupWithEvents,
  CreateGroupRejectedError,
  GroupExistsError,
  type AppendResult,
} from '../db/event-store';
import { errorBody } from '../http/errors';
import { CreateGroupRequest, type GroupResponse } from './groups.schema';

/** Calendar date `YYYY-MM-DD` of an instant in an IANA time zone (D28). */
export function localDate(timeZone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** Wire shape of a push result. Event IDs come from validated client events. */
type PushResultJson = Omit<PushResult, 'id'> & { id: string };

function toPushResult(r: AppendResult): PushResultJson {
  return { id: r.id, status: r.status, seq: r.seq, conflict: r.conflict, reason: r.reason };
}

/** Wire shape of `GroupResponse` without the ID brand. */
type GroupResponseJson = Omit<GroupResponse, 'id'> & { id: string };

/**
 * Group routes under the API prefix:
 * `POST /groups` creates a group and returns its raw token once (D01);
 * `GET /groups/:id` returns group metadata for the group of the bearer token.
 */
export function groupRoutes(db: Database): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();

  routes.post('/groups', async (c) => {
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json(errorBody('invalid_json', 'Request body is not valid JSON.'), 400);
    }
    const parsed = CreateGroupRequest.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({
        path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)),
        message: i.message,
      }));
      return c.json(errorBody('invalid_request', 'Request body is invalid.', issues), 400);
    }
    const [event, creator, ...others] = parsed.data.events;
    if (event === undefined || creator === undefined || event.type !== 'group.created') {
      return c.json(errorBody('invalid_request', 'Request body is invalid.'), 400);
    }

    // The raw token lives only in this scope and the response body. Only its hash is stored.
    const token = newGroupToken();
    let results: AppendResult[];
    try {
      results = await createGroupWithEvents(db, {
        tokenHash: hashGroupToken(token),
        event,
        followUp: [creator, ...others],
        device: {
          deviceId: creator.device_id,
          memberId: creator.entity_id,
          date: localDate(event.payload.time_zone),
        },
      });
    } catch (err) {
      if (err instanceof GroupExistsError) {
        return c.json(errorBody('group_exists', 'Group ID is already in use.'), 409);
      }
      if (err instanceof CreateGroupRejectedError) {
        return c.json(
          {
            ...errorBody('events_rejected', 'Initial events were not accepted.'),
            results: err.results.map(toPushResult),
          },
          409,
        );
      }
      throw err;
    }

    const body = {
      group_id: event.group_id,
      token,
      head_seq: results.length,
      results: results.map(toPushResult),
    };
    return c.json(body, 201);
  });

  routes.get('/groups/:id', groupAuth(db), (c) => {
    const group = c.get('group');
    // A token for another group gets the same 401 as a bad token: no group existence leak.
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const body: GroupResponseJson = {
      id: group.id,
      name: group.name,
      base_currency: group.baseCurrency,
      time_zone: group.timeZone,
      head_seq: group.headSeq,
    };
    return c.json(body);
  });

  return routes;
}
