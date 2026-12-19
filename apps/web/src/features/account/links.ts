import { MemberLinksResponse, SecurityLogResponse, type MemberLinkInfo } from '@balance/schema';
import { ApiError, call, getGroup, groupAuth, groupPath } from '../../api/client';
import type { GroupRow } from '../../db/schema';
import { newGroupToken } from '../../group/token';
import { t } from '../../i18n';
import { createStore } from '../../state/create-store';
import { syncInputs } from '../../state/sync-status';
import { useAsyncEffect } from '../layout/task';
import { buildClaimLink } from './pending';
import { signedIn } from './session';

/**
 * Who is linked to an account in each group, who this device's account acts as, and who the
 * admins are (D52). Kept in memory only: the server is the one source, asked again on each screen
 * that needs it. Unknown (offline, older server) reads as nobody linked.
 */
const links = createStore<Readonly<Record<string, MemberLinksResponse>>>({});

const EMPTY: MemberLinksResponse = { member_links: [], acting_member_id: null, admins: [] };

type GroupRef = Pick<GroupRow, 'group_id' | 'token' | 'grant'>;

const keep = (groupId: string, next: MemberLinksResponse) =>
  links.set((all) => ({ ...all, [groupId]: next }));

/** The links of a group. Asks the server on mount, when online, and after a sign-in or out. */
export function useMemberLinks(group: GroupRef | null): MemberLinksResponse {
  const online = syncInputs.use().online;
  const session = signedIn.use();
  const all = links.use();
  const groupId = group?.group_id ?? null;
  // The row object changes on every write; the group, the network, and the session matter.
  useAsyncEffect(async () => {
    if (group === null || !online) return;
    try {
      keep(group.group_id, (await getGroup(group.group_id, groupAuth(group))).links);
    } catch {
      // Offline or refused: keep what is known.
    }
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

/** The member actions of a group, as their route paths, in the order the card shows them. */
const MEMBER_ACTIONS = [
  'link',
  'claim-link',
  'admin',
  'admin/leave',
  'unlink',
  'reset',
  'reset/vote',
  'reset/cancel',
] as const;

export type MemberAction = (typeof MEMBER_ACTIONS)[number];

/** Runs one member action and keeps the links the server answers with. */
export async function runMemberAction(
  group: GroupRef,
  memberId: string,
  action: MemberAction,
  body: Record<string, unknown> = {},
): Promise<MemberLinksResponse> {
  const path = `${groupPath(group.group_id, 'members', memberId)}/${action}`;
  const parse = (json: unknown) => MemberLinksResponse.safeParse(json).data;
  const next = await call(path, parse, { method: 'POST', auth: groupAuth(group), body });
  keep(group.group_id, next);
  return next;
}

/**
 * Makes a claim link for one free member (D52): a new claim code that the server keeps for the
 * member, in the group link.
 */
export async function makeClaimLink(group: GroupRef & Pick<GroupRow, 'token'>, memberId: string) {
  const code = newGroupToken();
  await runMemberAction(group, memberId, 'claim-link', { code });
  return buildClaimLink({ groupId: group.group_id, token: group.token, memberId, code });
}

/** The text of a refused member action. */
export function memberActionError(error: unknown): string {
  const a = t.account;
  if (!(error instanceof ApiError)) return a.errors.failed;
  if (error.kind === 'network') return a.offline;
  if (error.status === 429) return a.errors.busy;
  const codes: Record<string, string> = {
    claim_needed: a.member.needClaim,
    member_linked: a.member.alreadyLinked,
    last_admin: a.member.lastAdmin,
    account_required: a.errors.session,
    session_invalid: a.errors.session,
    ...a.reset.errors,
  };
  return codes[error.code ?? ''] ?? a.errors.failed;
}

/** A claim from a link was refused (4xx), or failed another way. */
export function claimProblem(error: unknown): 'refused' | 'failed' {
  return error instanceof ApiError && error.kind === 'http' && error.status < 500
    ? 'refused'
    : 'failed';
}

/** One entry of the security log, with its place in the log (1 for the oldest) as its id. */
export type SecurityLogEntry = SecurityLogResponse['entries'][number] & { id: number };

/** The security log of a group, newest first. */
export async function readSecurityLog(group: GroupRef): Promise<SecurityLogEntry[]> {
  const parse = (json: unknown) => SecurityLogResponse.safeParse(json).data;
  const { entries } = await call(groupPath(group.group_id, 'security-log'), parse, {
    auth: groupAuth(group),
  });
  return entries.map((entry, at) => ({ ...entry, id: entries.length - at }));
}

/** Forget every group. For tests. */
export function resetLinks(): void {
  links.set({});
}

/** What the account card of one member shows, and the actions it offers (D52). */
export interface MemberAccountView {
  link: MemberLinkInfo | undefined;
  /** This device's account is the owner of the member. */
  mine: boolean;
  isAdmin: boolean;
  status: 'free' | 'freeSelf' | 'mine' | 'other';
  /** This device's member is free, but the group has an admin: it takes a claim link. */
  needClaim: boolean;
  /** This device's member is free and the device is signed out: sign in first. */
  signIn: boolean;
  /** In the order the card shows them. The server checks each one again. */
  actions: MemberAction[];
}

/** The account card of one member, from the links of the group. */
export function memberAccountView(
  state: MemberLinksResponse,
  memberId: string,
  self: boolean,
  isSignedIn: boolean,
): MemberAccountView {
  const link = linkOf(state, memberId);
  const me = state.acting_member_id;
  const mine = me === memberId;
  const isAdmin = state.admins.some((id) => id === memberId);
  const iAmAdmin = me !== null && state.admins.some((id) => id === me);
  // This device's member can be linked when its account has no member here yet. Once the group
  // has an admin (the first link makes one), it takes a claim link.
  const freeForMe = link === undefined && me === null && self;
  const hasAdmin = state.admins.length > 0;
  const reset = link?.reset ?? null;
  const offered: Record<MemberAction, boolean> = {
    link: freeForMe && !hasAdmin && isSignedIn,
    'claim-link': link === undefined && iAmAdmin,
    admin: link !== undefined && !mine && iAmAdmin && !isAdmin,
    'admin/leave': mine && isAdmin,
    unlink: mine,
    reset: link !== undefined && !mine && reset === null,
    'reset/vote':
      reset?.kind === 'vote' && !mine && me !== null && !reset.voters.some((id) => id === me),
    'reset/cancel': mine && reset !== null,
  };
  let status: MemberAccountView['status'] = mine ? 'mine' : 'other';
  if (link === undefined) status = self ? 'freeSelf' : 'free';
  return {
    link,
    mine,
    isAdmin,
    status,
    needClaim: freeForMe && hasAdmin,
    signIn: link === undefined && self && !isSignedIn,
    actions: MEMBER_ACTIONS.filter((a) => offered[a]),
  };
}
