import { Hono, type Context } from 'hono';
import {
  CreateGroupRequest,
  DEFAULT_DEMO_RESET_HOURS,
  type DemoInfo,
  EVENTS_REJECTED_CODE,
  GROUP_CREATION_CLOSED_CODE,
  type CreateGroupResponse,
  type GroupCreationMode,
  type InstanceResponse,
  type GroupResponse,
} from '@balance/schema';
import { groupAuth, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import { hashGroupToken, readBearerToken } from '../auth/token';
import { AUTH_HEADER } from '../constants';
import type { Database } from '../db/client';
import { linkFields } from './member-links';
import {
  createGroupWithEvents,
  EventsRejectedError,
  findCreateReplay,
  GroupExistsError,
  type AppendResult,
} from '../db/event-store';
import { GroupDeletedError } from '../db/group-security';
import { deletionPlannedOn, type RetentionSettings } from '../db/retention';
import { readCurrentDemo } from '../demo/reset';
import { errorBody } from '../http/errors';
import { parseJsonBody } from '../http/request';
import { InstanceFullError, instanceFullResponse, type InstanceGuard } from '../security/instance';
import type { CreateOutcome, RateLimits } from '../security/rate-limit';
import { QuotaExceededError, quotaResponse, type GroupQuota } from '../security/quota';
import type { GroupStateLoader } from '../sync/state-loader';
import { toPushResult, type PushResultJson } from '../sync/wire';
import { demoInfo, type DemoSwitch } from './demo';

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
type GroupResponseJson = Omit<GroupResponse, 'id' | 'member_links' | 'acting_member_id'> & {
  id: string;
  member_links: { member_id: string; linked_on: string }[];
  acting_member_id: string | null;
};

/**
 * Error code (409) of a create that cannot be stored because the group ID or the token is
 * already in use, and the request is not a retry of the create that made that group. The one
 * answer covers both causes and every mix of them, so it does not say which one collided.
 *
 * It still says that something collided (F13). That is accepted: group IDs are UUIDv7 with 74
 * random bits and tokens have 128 bits, so a stranger cannot guess a pair, and each probe uses
 * the strict per-IP create budget. The client needs the signal to make a new ID and token. The
 * retry rule is kept: same ID, same token, and the same events give the same 201.
 */
const GROUP_EXISTS_CODE = 'group_exists';

/** Fixed text of the 409. */
const GROUP_CONFLICT_MESSAGE = 'This group could not be created. Make a new link and try again.';

/** Error code of a create without a canonical group token in the Authorization header. */
const INVALID_TOKEN_CODE = 'invalid_token';

/** Options of `groupRoutes`. */
export interface GroupRoutesOptions {
  /** `client_ts` ahead of `server_ts` by more than this many milliseconds sets `clock_ahead`. */
  maxClockAheadMs: number;
  /** Instance-wide caps. */
  instance: InstanceGuard;
  /** Inactive group retention (O3), for the planned deletion date. Left out: never reported. */
  retention?: RetentionSettings;
  /** Who may create a group. Left out: `open`. */
  groupCreation?: GroupCreationMode;
  /** The public demo group (D36). Left out: no demo. */
  demo?: DemoSwitch & { resetHours: number };
  /** True when passkey accounts are on (D51, `PASSKEY_ORIGIN`). Left out: off. */
  accounts?: boolean;
}

/** Fixed text of the 403 of a closed create. */
const GROUP_CREATION_CLOSED_MESSAGE = 'New groups are created by the person who runs this server.';

/**
 * Group routes under the API prefix:
 * `POST /groups` creates a group with a client-made token (D01), retry safe, unless the server
 * is in `GROUP_CREATION=operator` mode (403 `group_creation_closed`);
 * `GET /instance` tells the app that mode and whether the demo group is on (D36);
 * `GET /groups/:id` returns group metadata for the group of the bearer token.
 */
export function groupRoutes(
  db: Database,
  loader: GroupStateLoader,
  quota: GroupQuota,
  limits: Pick<RateLimits, 'reserveGroupCreate' | 'chargeAuthFailure'>,
  options: GroupRoutesOptions,
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  const wire = (r: AppendResult) => toPushResult(r, options.maxClockAheadMs);

  // Public settings that the app reads at start. No auth, no database, nothing sensitive.
  routes.get('/instance', (c) => {
    return c.json({
      group_creation: options.groupCreation ?? 'open',
      demo: options.demo?.enabled() ?? false,
      accounts: options.accounts ?? false,
    } satisfies InstanceResponse);
  });

  routes.post('/groups', async (c) => {
    // A closed server refuses first: no token is read, no budget is held, nothing is stored.
    if (options.groupCreation === 'operator') {
      return c.json(errorBody(GROUP_CREATION_CLOSED_CODE, GROUP_CREATION_CLOSED_MESSAGE), 403);
    }
    // The client makes the 128-bit token and sends it like on every other call. Only its hash is
    // stored; the token is never echoed, logged, or put in an error.
    const token = readBearerToken(c.req.header(AUTH_HEADER));
    if (token === null) {
      const body = errorBody(INVALID_TOKEN_CODE, 'A new group token is missing or malformed.');
      return c.json(body, 400);
    }
    // Hold the create budgets before any work. The hold is settled below: only a stored group
    // keeps the instance-wide budget, and a refusal for server limits gives the IP budget back.
    const hold = limits.reserveGroupCreate(c);
    if (hold instanceof Response) return hold;
    let outcome: CreateOutcome = 'refused';
    try {
      const [response, result] = await createGroupRoute(c, token);
      outcome = result;
      return response;
    } finally {
      hold.settle(outcome);
    }
  });

  /** Runs one group create. Returns the response and how it ended, for the budgets. */
  async function createGroupRoute(c: Context, token: string): Promise<[Response, CreateOutcome]> {
    const parsed = await parseJsonBody(c, CreateGroupRequest);
    if (!parsed.ok) return [parsed.response, 'rejected'];
    const [event, creator, ...others] = parsed.data.events;
    if (event === undefined || creator === undefined || event.type !== 'group.created') {
      return [c.json(errorBody('invalid_request', 'Request body is invalid.'), 400), 'rejected'];
    }

    const tokenHash = hashGroupToken(token);
    const replayOf = () => findCreateReplay(db, event.group_id, tokenHash, parsed.data.events);
    let results: AppendResult[];
    let outcome: CreateOutcome = 'created';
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
        { loader, quota, instance: options.instance },
      );
    } catch (err) {
      if (err instanceof GroupExistsError || err instanceof InstanceFullError) {
        // A retry after a lost response: same ID, same token, same events gets the same 201.
        // This holds on a full instance too: the group is already stored.
        const replay = await replayOf();
        if (replay !== null) {
          results = replay;
          outcome = 'replay';
        } else if (err instanceof InstanceFullError) {
          return [instanceFullResponse(c), 'refused'];
        } else {
          return [c.json(errorBody(GROUP_EXISTS_CODE, GROUP_CONFLICT_MESSAGE), 409), 'rejected'];
        }
      } else if (err instanceof EventsRejectedError) {
        const body = {
          ...errorBody(EVENTS_REJECTED_CODE, 'Initial events were not accepted.'),
          results: err.results.map(wire),
          head_seq: 0,
        };
        return [c.json(body, 422), 'rejected'];
      } else if (err instanceof QuotaExceededError) {
        return [quotaResponse(c, err), 'refused'];
      } else if (err instanceof GroupDeletedError) {
        // Backstop: the store refuses a tombstoned ID or token with `GroupExistsError`. Same 409,
        // so a create never tells that a group was deleted (M4 security review, T10).
        return [c.json(errorBody(GROUP_EXISTS_CODE, GROUP_CONFLICT_MESSAGE), 409), 'rejected'];
      } else {
        throw err;
      }
    }

    const body: CreateGroupResponseJson = {
      group_id: event.group_id,
      head_seq: results.length,
      results: results.map(wire),
    };
    return [c.json(body, 201), outcome];
  }

  /** The demo facts of a demo group, from the demo pointer. Null when it no longer points here. */
  async function groupDemoInfo(groupId: string): Promise<DemoInfo | null> {
    const current = await readCurrentDemo(db);
    if (current === null || current.groupId !== groupId) return null;
    return demoInfo(current, options.demo?.resetHours ?? DEFAULT_DEMO_RESET_HOURS);
  }

  routes.get('/groups/:id', groupAuth(db, limits), async (c) => {
    const group = c.get('group');
    // A token for another group gets the same 401 as a bad token: no group existence leak.
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const retention = options.retention;
    const body: GroupResponseJson = {
      id: group.id,
      name: group.name,
      base_currency: group.baseCurrency,
      time_zone: group.timeZone,
      head_seq: group.headSeq,
      pin_set: group.pinSet,
      deletion_planned_on:
        retention === undefined ? null : await deletionPlannedOn(db, group.id, retention),
      demo: group.demo ? await groupDemoInfo(group.id) : null,
      ...(await linkFields(db, group.id, c.get('credentials').accountSessionHash)),
    };
    return c.json(body);
  });

  return routes;
}
