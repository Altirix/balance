import { MemberLinksResponse, SecurityLogResponse } from '@balance/schema';
import { call, groupPath, type GroupAuth } from './client';

/** Member link calls of a group (D52). */
const links = (json: unknown) => MemberLinksResponse.safeParse(json).data;

/** The member actions of a group (D52). */
export type MemberAction =
  | 'link'
  | 'unlink'
  | 'claim-link'
  | 'admin'
  | 'admin/leave'
  | 'reset'
  | 'reset/vote'
  | 'reset/cancel';

/** One member action. Returns the links of the group after it. */
export const memberActionCall = (
  groupId: string,
  auth: GroupAuth,
  memberId: string,
  action: MemberAction,
  body: Record<string, unknown> = {},
) =>
  call(`${groupPath(groupId, 'members', memberId)}/${action}`, links, {
    method: 'POST',
    auth,
    body,
  });

/** The security log of a group, newest first. */
export const securityLogCall = (groupId: string, auth: GroupAuth) =>
  call(groupPath(groupId, 'security-log'), (json) => SecurityLogResponse.safeParse(json).data, {
    auth,
  });
