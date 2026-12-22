import { localDate } from '@balance/core';
import {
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
import { sessionAccountId } from '../auth/account-auth';
import { hashGroupToken, readBearerToken } from '../auth/token';
import { AUTH_HEADER } from '../constants';
import {
  createGroupWithEvents,
  EventsRejectedError,
  findCreateReplay,
  type AppendResult,
} from '../db/event-store';
import { deleteGroupByMember, finishGroupPurge } from '../db/group-delete';
import {
  linkFields,
  readSecurityLog,
  runMemberAction,
  type MemberActionName,
} from '../db/member-access';
import { deletionPlannedOn, keepGroup } from '../db/retention';
import { readCurrentDemo, resetDemoGroup, type CurrentDemo } from '../demo/reset';
import { errorBody, Refusal, refusalResponse } from '../http/errors';
import { parseJsonBody, refuseNonJson } from '../http/request';
import type { Api, ApiContext } from '../http/route';
import { InstanceFullError, instanceFullResponse } from '../security/instance';
import { QuotaExceededError, quotaResponse } from '../security/quota';
import type { CreateOutcome } from '../security/rate-limit';
import { toPushResult, type PushResultJson } from '../sync/wire';

export interface DemoSwitch {
  enabled: () => boolean;
}

export const wireResult = (api: Api) => (r: AppendResult) =>
  toPushResult(r, api.limits.sync.maxClientClockAheadSeconds * 1000);

function demoInfo(demo: CurrentDemo, resetHours: number): DemoInfo {
  return { resets_at: demo.nextResetAt.toISOString(), reset_hours: resetHours };
}

/** No database, nothing secret. */
export function instance(c: ApiContext, api: Api): Response {
  const sso = api.passkey === null ? null : api.sso;
  return c.json({
    group_creation: api.groupCreation,
    demo: api.demo?.enabled() ?? false,
    accounts: api.passkey !== null,
    push: api.push,
    ...(sso === null ? {} : { sso: { name: sso.config.name, only: sso.config.only } }),
  } satisfies InstanceResponse);
}

/** Retry safe (D01). A closed server refuses before any token, budget or write (D34). */
export async function createGroup(c: ApiContext, api: Api): Promise<Response> {
  if (api.groupCreation === 'operator') {
    const text = 'New groups are created by the person who runs this server.';
    return c.json(errorBody(GROUP_CREATION_CLOSED_CODE, text), 403);
  }
  const token = readBearerToken(c.req.header(AUTH_HEADER));
  if (token === null) {
    return c.json(errorBody('invalid_token', 'A new group token is missing or malformed.'), 400);
  }
  // Only a stored group keeps the instance-wide budget; a server refusal gives the IP's back.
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
      date: localDate(event.payload.time_zone, new Date()),
    };
    results = await createGroupWithEvents(
      api.db,
      { tokenHash, event, followUp: [creator, ...others], device },
      { loader: api.loader, quota: api.limits.quota, instance: api.instance },
    );
  } catch (err) {
    // A tombstoned ID or token is `group_exists` too, so a create never tells of a delete (T10).
    const exists = err instanceof Refusal && err.code === 'group_exists';
    if (exists || err instanceof InstanceFullError) {
      // A retry after a lost response gets the same 201, also on a full instance.
      const replay = await findCreateReplay(api.db, event.group_id, tokenHash, all);
      if (replay !== null) {
        results = replay;
        outcome = 'replay';
      } else if (exists) {
        return [refusalResponse(c, 'group_exists'), 'rejected'];
      } else {
        return [instanceFullResponse(c), 'refused'];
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
    } else if (err instanceof Refusal && err.code === 'group_deleted') {
      return [refusalResponse(c, 'group_exists'), 'rejected'];
    } else {
      throw err;
    }
  }
  const body: Omit<CreateGroupResponse, 'group_id' | 'results'> & {
    group_id: string;
    results: PushResultJson[];
  } = { group_id: event.group_id, head_seq: results.length, results: results.map(wire) };
  return [c.json(body, 201), outcome];
}

export async function readGroup(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const body: Omit<GroupResponse, 'id' | 'member_links' | 'acting_member_id' | 'admins'> & {
    id: string;
  } = {
    id: group.id,
    name: group.name,
    base_currency: group.baseCurrency,
    time_zone: group.timeZone,
    head_seq: group.headSeq,
    pin_set: group.pinSet,
    deletion_planned_on: await deletionPlannedOn(api.db, group.id, api.limits.retention),
    demo: group.demo ? await groupDemoInfo(api, group.id) : null,
  };
  return c.json({
    ...body,
    ...(await linkFields(api.db, group.id, c.get('credentials').accountSessionHash)),
  });
}

async function groupDemoInfo(api: Api, groupId: string): Promise<DemoInfo | null> {
  const current = await readCurrentDemo(api.db);
  if (current === null || current.groupId !== groupId) return null;
  const hours = api.demo === undefined ? DEFAULT_DEMO_RESET_HOURS : api.limits.demo.resetHours;
  return demoInfo(current, hours);
}

export async function deleteGroup(
  c: ApiContext,
  api: Api,
  body: DeleteGroupRequest,
): Promise<Response> {
  const group = c.get('group');
  const { tokenHash, grantHash } = c.get('credentials');
  await deleteGroupByMember(api.db, {
    groupId: group.id,
    credentials: { tokenHash, grantHash },
    confirmName: body.confirm_name,
    loader: api.loader,
  });
  // No scan job of a deleted group goes on to the GPU or waits in memory (M5 review, U12).
  api.scan?.dropGroup(group.id);
  // The group is gone from the commit above; a failed purge is finished by the worker.
  try {
    await finishGroupPurge(api.db, api.storage, group.id);
  } catch (err) {
    api.onUnhandledError?.(err instanceof Error ? err : new Error('purge failed'));
  }
  return c.json({ deleted: true } satisfies DeleteGroupResponse);
}

export async function keep(c: ApiContext, api: Api): Promise<Response> {
  const group = c.get('group');
  const { tokenHash, grantHash } = c.get('credentials');
  const planned = await keepGroup(api.db, group.id, { tokenHash, grantHash }, api.limits.retention);
  return c.json({ deletion_planned_on: planned } satisfies KeepGroupResponse);
}

/** The first call makes the demo group (D36). */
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const memberAction =
  (name: MemberActionName) =>
  async (c: ApiContext, api: Api): Promise<Response> => {
    const groupId = c.get('group').id;
    const memberId = c.req.param('memberId') ?? '';
    if (!UUID.test(memberId)) return c.json(errorBody('not_found', 'No such member.'), 404);
    const accountId = name === 'reset' ? await sessionAccountId(api.db, c) : c.get('accountId');
    const notJson = refuseNonJson(c);
    if (notJson !== null) return notJson;
    const body: unknown = await c.req.json().catch(() => ({}));
    const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
    const credentials = { tokenHash, grantHash };
    await runMemberAction(api.db, api.loader, name, {
      groupId,
      memberId,
      credentials,
      accountId,
      now: api.now(),
      body,
    });
    return c.json(await linkFields(api.db, groupId, accountSessionHash));
  };

export async function securityLog(c: ApiContext, api: Api): Promise<Response> {
  return c.json({ entries: await readSecurityLog(api.db, c.get('group').id) });
}
