import { useEffect } from 'react';
import type { MemberLinkInfo, MemberLinksResponse } from '@balance/schema';
import { getGroup, type GroupAuth } from '../../api/client';
import { memberActionCall, type MemberAction } from '../../api/accounts';
import type { GroupRow } from '../../db/schema';
import { createStore } from '../../state/create-store';
import { syncInputs } from '../../state/sync-status';
import { signedIn } from './account';

/**
 * Who is linked to an account in each group, who the account of this device acts as, and who the
 * admins are (D52). Kept in memory only: the server is the one source, and it is asked again on
 * each screen that needs it. Unknown (offline, older server) reads as nobody linked.
 */
const links = createStore<Readonly<Record<string, MemberLinksResponse>>>({});

const EMPTY: MemberLinksResponse = { member_links: [], acting_member_id: null, admins: [] };

/** The credentials of a stored group. */
export function groupAuth(group: Pick<GroupRow, 'token' | 'grant'>): GroupAuth {
  return { token: group.token, grant: group.grant ?? null };
}

function keep(groupId: string, next: MemberLinksResponse): void {
  links.set((all) => ({ ...all, [groupId]: next }));
}

/** Asks the server again. Quiet on any failure: what is known stays. */
async function refreshLinks(group: Pick<GroupRow, 'group_id' | 'token' | 'grant'>) {
  try {
    const info = await getGroup(group.group_id, groupAuth(group));
    keep(group.group_id, info.links);
  } catch {
    // Offline or refused: keep what is known.
  }
}

/** The links of a group. Asks the server on mount, when online, and after a sign-in or out. */
export function useMemberLinks(
  group: Pick<GroupRow, 'group_id' | 'token' | 'grant'> | null,
): MemberLinksResponse {
  const online = syncInputs.use().online;
  const session = signedIn.use();
  const all = links.use();
  const groupId = group?.group_id ?? null;
  useEffect(() => {
    if (group !== null && online) void refreshLinks(group);
    // The row object changes on every write; the group, the network, and the session matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the row object changes on every write, see above
  }, [groupId, online, session]);
  return groupId === null ? EMPTY : (all[groupId] ?? EMPTY);
}

/** The link of one member, or undefined when it is free. */
export function linkOf(state: MemberLinksResponse, memberId: string): MemberLinkInfo | undefined {
  return state.member_links.find((l) => l.member_id === memberId);
}

/** True when the member is linked to an account that is not the one of this device. */
export function lockedForMe(state: MemberLinksResponse, memberId: string): boolean {
  return linkOf(state, memberId) !== undefined && state.acting_member_id !== memberId;
}

/** Runs one member action and keeps the links the server answers with. */
export async function runMemberAction(
  group: Pick<GroupRow, 'group_id' | 'token' | 'grant'>,
  memberId: string,
  action: MemberAction,
  body: Record<string, unknown> = {},
): Promise<MemberLinksResponse> {
  const next = await memberActionCall(group.group_id, groupAuth(group), memberId, action, body);
  keep(group.group_id, next);
  return next;
}

/** Forget every group. For tests. */
export function resetLinks(): void {
  links.set({});
}

/** What the account card of one member shows and offers (D52). The server checks each action. */
export interface MemberAccountView {
  link: MemberLinkInfo | undefined;
  /** This device's account is the owner of the member. */
  mine: boolean;
  isAdmin: boolean;
  status: 'free' | 'freeSelf' | 'mine' | 'other';
  /** This device's member is free, but the group has an admin: it takes a claim link. */
  needClaim: boolean;
  offers: {
    signIn: boolean;
    link: boolean;
    claimLink: boolean;
    makeAdmin: boolean;
    leaveAdmin: boolean;
    unlink: boolean;
  };
}

/** The account card of one member, from the links of the group. */
export function memberAccountView(
  state: MemberLinksResponse,
  memberId: string,
  self: boolean,
  isSignedIn: boolean,
): MemberAccountView {
  const link = linkOf(state, memberId);
  const acting = state.acting_member_id;
  const mine = acting === memberId;
  const isAdmin = state.admins.some((id) => id === memberId);
  const iAmAdmin = acting !== null && state.admins.some((id) => id === acting);
  const hasAdmin = state.admins.length > 0;
  // This device's member can be linked when the account has no member here yet, and the group
  // has no admin (then the first link makes the admin). Else it takes a claim link.
  const freeForMe = link === undefined && acting === null && self;
  let status: MemberAccountView['status'] = mine ? 'mine' : 'other';
  if (link === undefined) status = self ? 'freeSelf' : 'free';
  return {
    link,
    mine,
    isAdmin,
    status,
    needClaim: freeForMe && hasAdmin,
    offers: {
      signIn: link === undefined && self && !isSignedIn,
      link: freeForMe && !hasAdmin && isSignedIn,
      claimLink: link === undefined && iAmAdmin,
      makeAdmin: link !== undefined && !mine && iAmAdmin && !isAdmin,
      leaveAdmin: mine && isAdmin,
      unlink: mine,
    },
  };
}
