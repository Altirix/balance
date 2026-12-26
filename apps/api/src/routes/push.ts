import {
  MemberId,
  type PushStatusResponse,
  type RemindRequest,
  type RemindResponse,
  type RemovePushRequest,
  type SubscribePushRequest,
} from '@balance/schema';
import {
  askReminder,
  ensurePushKeys,
  reachableMembers,
  removeSubscription,
  storeSubscription,
} from '../db/push';
import { errorBody } from '../http/errors';
import type { Api, ApiContext } from '../http/route';

/** Push notifications and reminders to pay (D61). */

export async function pushStatus(c: ApiContext, api: Api): Promise<Response> {
  const { publicKey } = await ensurePushKeys(api.db);
  const members = await reachableMembers(api.db, c.get('group').id);
  return c.json({
    public_key: publicKey,
    reachable: members.map((id) => MemberId.parse(id)),
  } satisfies PushStatusResponse);
}

export async function subscribePush(
  c: ApiContext,
  api: Api,
  device: SubscribePushRequest,
): Promise<Response> {
  const { tokenHash, grantHash } = c.get('credentials');
  const groupId = c.get('group').id;
  await storeSubscription(api.db, api.loader, {
    groupId,
    credentials: { tokenHash, grantHash },
    device,
  });
  return pushStatus(c, api);
}

export async function removePush(
  c: ApiContext,
  api: Api,
  body: RemovePushRequest,
): Promise<Response> {
  await removeSubscription(api.db, c.get('group').id, body.endpoint);
  return pushStatus(c, api);
}

export async function remind(c: ApiContext, api: Api, body: RemindRequest): Promise<Response> {
  const to = MemberId.safeParse(c.req.param('memberId')).data;
  if (to === undefined) return c.json(errorBody('not_found', 'No such member.'), 404);
  const { tokenHash, grantHash, accountSessionHash } = c.get('credentials');
  const result = await askReminder(api.db, {
    groupId: c.get('group').id,
    credentials: { tokenHash, grantHash },
    from: body.from_member_id,
    to,
    sessionHash: accountSessionHash,
    now: api.now(),
  });
  return c.json({ result } satisfies RemindResponse);
}
