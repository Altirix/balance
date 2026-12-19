import {
  CONFIRMATION_MISMATCH_CODE,
  CreateGroupRequest,
  type CreateGroupResponse,
  DEFAULT_DEMO_RESET_HOURS,
  type DeleteGroupRequest,
  type DeleteGroupResponse,
  type DemoInfo,
  type DemoResponse,
  EVENTS_REJECTED_CODE,
  GROUP_CREATION_CLOSED_CODE,
  GroupId,
  type GroupResponse,
  type InstanceResponse,
  type KeepGroupResponse,
} from '@balance/schema';
import { hashGroupToken, readBearerToken } from '../auth/token';
import { AUTH_HEADER } from '../constants';
import {
  createGroupWithEvents,
  EventsRejectedError,
  findCreateReplay,
  GroupExistsError,
  type AppendResult,
} from '../db/event-store';
import {
  ConfirmationMismatchError,
  deleteGroupByMember,
  finishGroupPurge,
} from '../db/group-delete';
import { GroupDeletedError } from '../db/group-security';
import { deletionPlannedOn, keepGroup } from '../db/retention';
import { readCurrentDemo, resetDemoGroup, type CurrentDemo } from '../demo/reset';
import { errorBody } from '../http/errors';
import { parseJsonBody } from '../http/request';
import type { Api, ApiContext } from '../http/route';
import { localDate } from '../local-date';
import { InstanceFullError, instanceFullResponse } from '../security/instance';
import { QuotaExceededError, quotaResponse } from '../security/quota';
import type { CreateOutcome } from '../security/rate-limit';
import { toPushResult, type PushResultJson } from '../sync/wire';
import { linkFields } from './member-links';

/*
 * Group routes: the public instance settings, create (D01, D34), metadata, delete (D27), "Keep
 * group" (O3), and the public demo group link (D36).
 */

/** The demo group switch of a running app (D36). */
export interface DemoSwitch {
  /** True while the server offers the demo group (`DEMO_GROUP=on`). */
  enabled: () => boolean;
}

/** Wire shape of `CreateGroupResponse` without ID brands. */
type CreateGroupResponseJson = Omit<CreateGroupResponse, 'group_id' | 'results'> & {
  group_id: string;
  results: PushResultJson[];
};

/** Wire shape of `GroupResponse` without the ID brand. */
type GroupResponseJson = Omit<
  GroupResponse,
  'id' | 'member_links' | 'acting_member_id' | 'admins'
> & { id: string } & Awaited<ReturnType<typeof linkFields>>;

/**
 * The 409 of a create whose group ID or token is in use, and that is not a retry of the create
 * that made that group. One answer for both causes, so it does not say which one collided.
 *
 * It still says that something collided (F13). That is accepted: group IDs are UUIDv7 with 74
 * random bits and tokens have 128 bits, so a stranger cannot guess a pair, and each probe uses
 * the strict per-IP create budget. The client needs the signal to make a new ID and token. The
 * retry rule is kept: same ID, same token, and the same events give the same 201.
 */
const groupExists = (c: ApiContext) =>
  c.json(
    errorBody('group_exists', 'This group could not be created. Make a new link and try again.'),
    409,
  );

/** The `clock_ahead` limit of push results, in milliseconds. */
export const wireResult = (api: Api) => (r: AppendResult) =>
  toPushResult(r, api.limits.sync.maxClientClockAheadSeconds * 1000);

/** The demo facts that a member's device gets with the group metadata. */
function demoInfo(demo: CurrentDemo, resetHours: number): DemoInfo {
  return { resets_at: demo.nextResetAt.toISOString(), reset_hours: resetHours };
}

/** `GET /instance`: public settings that the app reads at start. No database, nothing secret. */
export function instance(c: ApiContext, api: Api): Response {
  const sso = api.passkey === null ? null : api.sso;
  return c.json({
    group_creation: api.groupCreation,
    demo: api.demo?.enabled() ?? false,
    accounts: api.passkey !== null,
    ...(sso === null ? {} : { sso: { name: sso.config.name, only: sso.config.only } }),
  } satisfies InstanceResponse);
}

/**
 * `POST /groups`: a group with a client-made token (D01), retry safe. A closed server refuses
 * first: no token is read, no budget is held, nothing is stored (D34).
 */
export async function createGroup(c: ApiContext, api: Api): Promise<Response> {
  if (api.groupCreation === 'operator') {
    const text = 'New groups are created by the person who runs this server.';
    return c.json(errorBody(GROUP_CREATION_CLOSED_CODE, text), 403);
  }
  // Only the hash of the token is stored; it is never echoed, logged, or put in an error.
  const token = readBearerToken(c.req.header(AUTH_HEADER));
  if (token === null) {
    const body = errorBody('invalid_token', 'A new group token is missing or malformed.');
    return c.json(body, 400);
  }
  // The budgets are held before any work. Only a stored group keeps the instance-wide budget,
  // and a refusal for server limits gives the IP budget back.
  const hold = api.rate.reserveGroupCreate(c);
  if (hold instanceof Response) return hold;
  let outcome: CreateOutcome = 'refused';
  try {
    const [response, result] = await storeGroup(c, api, token);
    outcome = result;
    return response;
  } finally {
    hold.settle(outcome);
  }
}

/** Runs one group create: the response, and how it ended for the budgets. */
async function storeGroup(
  c: ApiContext,
  api: Api,
  token: string,
): Promise<[Response, CreateOutcome]> {
  const parsed = await parseJsonBody(c, CreateGroupRequest);
  if (!parsed.ok) return [parsed.response, 'rejected'];
  const all = parsed.data.events;
  const [event, creator, ...others] = all;
  if (event === undefined || creator === undefined || event.type !== 'group.created') {
    return [c.json(errorBody('invalid_request', 'Request body is invalid.'), 400), 'rejected'];
  }
  const tokenHash = hashGroupToken(token);
  const wire = wireResult(api);
  let results: AppendResult[];
  let outcome: CreateOutcome = 'created';
  try {
    const device = {
      deviceId: creator.device_id,
      memberId: creator.entity_id,
      date: localDate(event.payload.time_zone),
    };
    results = await createGroupWithEvents(
      api.db,
      { tokenHash, event, followUp: [creator, ...others], device },
      { loader: api.loader, quota: api.limits.quota, instance: api.instance },
    );
  } catch (err) {
    if (err instanceof GroupExistsError || err instanceof InstanceFullError) {
      // A retry after a lost response: same ID, same token, same events gets the same 201.
      // This holds on a full instance too: the group is already stored.
      const replay = await findCreateReplay(api.db, event.group_id, tokenHash, all);
      if (replay !== null) {
        results = replay;
        outcome = 'replay';
      } else if (err instanceof InstanceFullError) {
        return [instanceFullResponse(c), 'refused'];
      } else {
        return [groupExists(c), 'rejected'];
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
      return [groupExists(c), 'rejected'];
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

/** `GET /groups/:id`: the metadata of the group of the token. */
export async function readGroup(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const body: GroupResponseJson = {
    id: group.id,
    name: group.name,
    base_currency: group.baseCurrency,
    time_zone: group.timeZone,
    head_seq: group.headSeq,
    pin_set: group.pinSet,
    deletion_planned_on: await deletionPlannedOn(api.db, group.id, api.limits.retention),
    demo: group.demo ? await groupDemoInfo(api, group.id) : null,
    ...(await linkFields(api.db, group.id, c.get('credentials').accountSessionHash)),
  };
  return c.json(body);
}

/** The demo facts of a demo group, from the demo pointer. Null when it no longer points here. */
async function groupDemoInfo(api: Api, groupId: string): Promise<DemoInfo | null> {
  const current = await readCurrentDemo(api.db);
  if (current === null || current.groupId !== groupId) return null;
  const hours = api.demo === undefined ? DEFAULT_DEMO_RESET_HOURS : api.limits.demo.resetHours;
  return demoInfo(current, hours);
}

/**
 * `POST /groups/:id/delete` (D27): marks the group deleted, then purges its files and rows. A
 * later request with the same token gets 410 `group_deleted`.
 */
export async function deleteGroup(
  c: ApiContext,
  api: Api,
  body: DeleteGroupRequest,
): Promise<Response> {
  const group = c.get('group');
  const { tokenHash, grantHash } = c.get('credentials');
  try {
    await deleteGroupByMember(api.db, {
      groupId: group.id,
      credentials: { tokenHash, grantHash },
      confirmName: body.confirm_name,
      loader: api.loader,
    });
  } catch (err) {
    if (err instanceof ConfirmationMismatchError) {
      return c.json(errorBody(CONFIRMATION_MISMATCH_CODE, 'The group name does not match.'), 422);
    }
    throw err;
  }
  // No scan job of a deleted group goes on to the GPU or waits in memory (M5 review, U12).
  api.scan?.dropGroup(group.id);
  // The group is gone for every client from the commit above. If the purge of files and rows
  // fails, the marked row stays and the worker finishes it on its next tick.
  try {
    await finishGroupPurge(api.db, api.storage, group.id);
  } catch (err) {
    api.onUnhandledError?.(err instanceof Error ? err : new Error('purge failed'));
  }
  return c.json({ deleted: true } satisfies DeleteGroupResponse);
}

/** `POST /groups/:id/keep`: counts as activity in the retention warning period (O3). */
export async function keep(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const { tokenHash, grantHash } = c.get('credentials');
  const planned = await keepGroup(api.db, group.id, { tokenHash, grantHash }, api.limits.retention);
  return c.json({ deletion_planned_on: planned } satisfies KeepGroupResponse);
}

/**
 * `GET /demo` (D36): the link of the current demo group. The first call after the switch is
 * turned on makes the demo group (`resetDemoGroup` with `missing`, safe against racing callers).
 */
export async function demoLink(c: ApiContext, api: Api): Promise<Response> {
  const { db, loader, limits } = api;
  const current =
    (await readCurrentDemo(db)) ?? (await resetDemoGroup({ db, loader, limits }, 'missing')).demo;
  const body: DemoResponse = {
    group_id: GroupId.parse(current.groupId),
    token: current.token,
    ...demoInfo(current, limits.demo.resetHours),
  };
  return c.json(body);
}
