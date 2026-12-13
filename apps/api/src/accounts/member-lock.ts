import type { ClientEvent } from '@balance/schema';
import { findSession, linksOfGroup } from '../db/accounts';
import type { Transaction } from '../db/client';

/**
 * Member lock checks of a push (D51). A member linked to an account is locked:
 *
 * | Event | Allowed when |
 * |---|---|
 * | any event with a linked member as author | the request is signed in to that member's account |
 * | `member.updated` of a linked member | the same |
 * | `entity.rolled_back` of a linked member | the same |
 *
 * Archiving, restoring, and the active periods of a member stay open to every member: they move no
 * money to another person and they belong to the group. The worker is never checked.
 */

/** The links of a group and the member the request acts as, read under the group row lock. */
export interface MemberLockView {
  linked: ReadonlySet<string>;
  /** The member that the account of the request is linked to, or null. */
  acting: string | null;
}

/** The push writes as a linked member, and the request is not signed in to its account. */
export class AccountRequiredError extends Error {
  constructor() {
    super('Push writes as a linked member without its account');
    this.name = 'AccountRequiredError';
  }
}

/** Fixed reason of an event that changes a member linked to another account. */
export const MEMBER_LOCKED_REASON =
  'This member is linked to an account. Only its owner can change it.';

/**
 * Reads the lock view of a group inside the append transaction. Null when no member is linked:
 * then nothing is checked and the session is not read.
 */
export async function readMemberLocks(
  tx: Transaction,
  groupId: string,
  sessionHash: Uint8Array | null,
): Promise<MemberLockView | null> {
  const links = await linksOfGroup(tx, groupId);
  if (links.length === 0) return null;
  const accountId = sessionHash === null ? null : await findSession(tx, sessionHash);
  const acting = accountId === null ? undefined : links.find((l) => l.accountId === accountId);
  return { linked: new Set(links.map((l) => l.memberId)), acting: acting?.memberId ?? null };
}

/** What an event breaks: `account` (sign in as its author), `member` (not yours), or null. */
export function memberLockProblem(
  view: MemberLockView,
  e: ClientEvent,
): 'account' | 'member' | null {
  const author = e.author_kind === 'member' ? e.author_member_id : null;
  if (author !== null && view.linked.has(String(author)) && view.acting !== String(author)) {
    return 'account';
  }
  const target = String(e.entity_id);
  const changesMember =
    e.entity_type === 'member' && (e.type === 'member.updated' || e.type === 'entity.rolled_back');
  if (changesMember && view.linked.has(target) && view.acting !== target) return 'member';
  return null;
}
