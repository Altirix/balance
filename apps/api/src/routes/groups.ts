import { Hono } from 'hono';
import {
  CreateGroupRequest,
  EVENTS_REJECTED_CODE,
  type CreateGroupResponse,
  type GroupResponse,
} from '@balance/schema';
import { groupAuth, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import { hashGroupToken, readBearerToken } from '../auth/token';
import { AUTH_HEADER } from '../constants';
import type { Database } from '../db/client';
import {
  createGroupWithEvents,
  EventsRejectedError,
  findCreateReplay,
  GroupExistsError,
  type AppendResult,
} from '../db/event-store';
import { errorBody } from '../http/errors';
import { parseJsonBody } from '../http/request';
import { QuotaExceededError, quotaResponse, type GroupQuota } from '../security/quota';
import type { GroupStateLoader } from '../sync/state-loader';
import { toPushResult, type PushResultJson } from '../sync/wire';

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

/** Wire shape of `CreateGroupResponse` without ID brands. */
type CreateGroupResponseJson = Omit<CreateGroupResponse, 'group_id' | 'results'> & {
  group_id: string;
  results: PushResultJson[];
};

/** Wire shape of `GroupResponse` without the ID brand. */
type GroupResponseJson = Omit<GroupResponse, 'id'> & { id: string };

/** Error code of a create whose group ID is taken (by another token or other events). */
export const GROUP_EXISTS_CODE = 'group_exists';

/** Error code of a create without a canonical group token in the Authorization header. */
export const INVALID_TOKEN_CODE = 'invalid_token';

/**
 * Group routes under the API prefix:
 * `POST /groups` creates a group with a client-made token (D01), retry safe;
 * `GET /groups/:id` returns group metadata for the group of the bearer token.
 */
export function groupRoutes(
  db: Database,
  loader: GroupStateLoader,
  quota: GroupQuota,
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();

  routes.post('/groups', async (c) => {
    // The client makes the 128-bit token and sends it like on every other call. Only its hash is
    // stored; the token is never echoed, logged, or put in an error.
    const token = readBearerToken(c.req.header(AUTH_HEADER));
    if (token === null) {
      const body = errorBody(INVALID_TOKEN_CODE, 'A new group token is missing or malformed.');
      return c.json(body, 400);
    }
    const parsed = await parseJsonBody(c, CreateGroupRequest);
    if (!parsed.ok) return parsed.response;
    const [event, creator, ...others] = parsed.data.events;
    if (event === undefined || creator === undefined || event.type !== 'group.created') {
      return c.json(errorBody('invalid_request', 'Request body is invalid.'), 400);
    }

    const tokenHash = hashGroupToken(token);
    let results: AppendResult[];
    try {
      results = await createGroupWithEvents(
        db,
        {
          tokenHash,
          event,
          followUp: [creator, ...others],
          device: {
            deviceId: creator.device_id,
            memberId: creator.entity_id,
            date: localDate(event.payload.time_zone),
          },
        },
        { loader, quota },
      );
    } catch (err) {
      if (err instanceof GroupExistsError) {
        // A retry after a lost response: same ID, same token, same events gets the same 201.
        const replay = await findCreateReplay(db, event.group_id, tokenHash, parsed.data.events);
        if (replay === null) {
          return c.json(errorBody(GROUP_EXISTS_CODE, 'Group ID is already in use.'), 409);
        }
        results = replay;
      } else if (err instanceof EventsRejectedError) {
        const body = {
          ...errorBody(EVENTS_REJECTED_CODE, 'Initial events were not accepted.'),
          results: err.results.map(toPushResult),
          head_seq: 0,
        };
        return c.json(body, 422);
      } else if (err instanceof QuotaExceededError) {
        return quotaResponse(c, err);
      } else {
        throw err;
      }
    }

    const body: CreateGroupResponseJson = {
      group_id: event.group_id,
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
