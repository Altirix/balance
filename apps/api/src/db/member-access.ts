import { createHash } from 'node:crypto';
import { and, asc, desc, eq, isNull, type Column } from 'drizzle-orm';
import {
  type ClientEvent,
  MEMBER_RESET_TIMED_WAIT_DAYS,
  MEMBER_RESET_VOTE_WAIT_HOURS,
  SECURITY_LOG_KINDS,
} from '@balance/schema';
import { tokenHashesEqual } from '../auth/token';
import { findSession } from './accounts';
import type { Database, Transaction } from './client';
import {
  groupAdmins,
  groupSecurityLog,
  memberClaims,
  memberLinks,
  memberResets,
  memberResetVotes,
} from './schema/index';

/**
 * Who may act for a member of a group (D52): links to accounts, admins and their claim links,
 * resets, and the security log every link holder reads.
 *
 * - A linked member is locked: only its account changes it (see accounts/member-lock.ts).
 * - The first member linked becomes admin. An admin hands out one-use claim links (7 days) for
 *   free members and can make another linked member admin; it cannot touch a linked member.
 * - A reset is the way back for an owner who lost every passkey and the recovery code. With two
 *   or more other members linked before the day it started, it needs a majority of their votes
 *   (only theirs count), then waits
 *   `MEMBER_RESET_VOTE_WAIT_HOURS`; with fewer it waits `MEMBER_RESET_TIMED_WAIT_DAYS`. The owner
 *   can cancel. When due, the member is unlinked and its payment details cleared: a person who
 *   abused a reset gets an empty member, never a working handle.
 *
 * Every change runs inside the caller's group transaction (group row locked).
 */

const HOUR_MS = 3_600_000;
const CLAIM_LINK_TTL_MS = 7 * 24 * HOUR_MS;
/** Fewest other linked members for a vote. With fewer, the reset waits instead. */
const MIN_VOTERS = 2;
const SECURITY_LOG_READ_LIMIT = 100;

export type SecurityLogKind = (typeof SECURITY_LOG_KINDS)[number];

/** Why an action was refused. The routes turn each into a fixed response. */
export type AccessReason =
  | 'unknown'
  | 'member_linked'
  | 'not_linked'
  | 'exists'
  | 'none'
  | 'not_voter'
  | 'not_owner'
  | 'voted'
  | 'not_admin'
  | 'claim_needed'
  | 'last_admin';

export class AccessRefusal extends Error {
  constructor(readonly reason: AccessReason) {
    super(`Member access refused: ${reason}`);
    this.name = 'AccessRefusal';
  }
}

function refuse(reason: AccessReason): never {
  throw new AccessRefusal(reason);
}

/** The row of one member of one group, in a table keyed by both. */
const memberRow = (
  table: { groupId: Column; memberId: Column },
  groupId: string,
  memberId: string,
) => and(eq(table.groupId, groupId), eq(table.memberId, memberId));

/** True when the member is linked to an account. */
async function isLinked(tx: Transaction, groupId: string, memberId: string): Promise<boolean> {
  return (await linksOfGroup(tx, groupId)).some((l) => l.memberId === memberId);
}

/** SHA-256 of a claim code. 128 random bits: a fast hash is enough. */
export function hashClaimCode(code: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(code, 'utf8').digest());
}

// --- Links -------------------------------------------------------------------------------------

/** The links of a group, oldest first. */
export async function linksOfGroup(db: Pick<Database, 'select'>, groupId: string) {
  return db
    .select({
      memberId: memberLinks.memberId,
      accountId: memberLinks.accountId,
      linkedOn: memberLinks.linkedOn,
    })
    .from(memberLinks)
    .where(eq(memberLinks.groupId, groupId))
    .orderBy(asc(memberLinks.linkedOn), asc(memberLinks.memberId));
}

/** The member that `accountId` is linked to in these links, or null. */
export function actingMember(
  links: readonly { memberId: string; accountId: string }[],
  accountId: string | null,
): string | null {
  return links.find((l) => accountId !== null && l.accountId === accountId)?.memberId ?? null;
}

/** Links a member to an account. Refused when either is linked already. */
export async function insertLink(
  tx: Transaction,
  link: { groupId: string; memberId: string; accountId: string; date: string },
): Promise<void> {
  const inserted = await tx
    .insert(memberLinks)
    .values({ ...link, linkedOn: link.date })
    .onConflictDoNothing()
    .returning({ memberId: memberLinks.memberId });
  if (inserted.length === 0) refuse('member_linked');
}

/** Unlinks a member; with `accountId`, only from that account. False when it was not linked. */
export async function deleteLink(
  tx: Transaction,
  link: { groupId: string; memberId: string; accountId: string | null },
): Promise<boolean> {
  const owner = link.accountId === null ? undefined : eq(memberLinks.accountId, link.accountId);
  const removed = await tx
    .delete(memberLinks)
    .where(and(memberRow(memberLinks, link.groupId, link.memberId), owner))
    .returning({ memberId: memberLinks.memberId });
  return removed.length > 0;
}

/** After a member stopped being linked: drops its reset, logs it, and settles the admins. */
export async function afterUnlink(
  tx: Transaction,
  entry: { groupId: string; memberId: string; date: string; kind: SecurityLogKind },
  actor: string | null,
): Promise<void> {
  await dropReset(tx, entry.groupId, entry.memberId);
  await logSecurity(tx, entry, actor);
  await settleAdmins(tx, entry.groupId, entry.date);
}

// --- Member lock ------------------------------------------------------------------------------

/**
 * Lock checks of a push. A member linked to an account is locked:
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
  return { linked: new Set(links.map((l) => l.memberId)), acting: actingMember(links, accountId) };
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

// --- Security log ------------------------------------------------------------------------------

export async function logSecurity(
  tx: Transaction,
  entry: { groupId: string; memberId: string; date: string; kind: SecurityLogKind },
  actor: string | null,
): Promise<void> {
  await tx.insert(groupSecurityLog).values({
    groupId: entry.groupId,
    on: entry.date,
    kind: entry.kind,
    memberId: entry.memberId,
    actorMemberId: actor,
  });
}

/** The newest security log entries of a group, in wire shape. */
export async function readSecurityLog(db: Pick<Database, 'select'>, groupId: string) {
  const rows = await db
    .select({
      on: groupSecurityLog.on,
      kind: groupSecurityLog.kind,
      member_id: groupSecurityLog.memberId,
      actor_member_id: groupSecurityLog.actorMemberId,
    })
    .from(groupSecurityLog)
    .where(eq(groupSecurityLog.groupId, groupId))
    .orderBy(desc(groupSecurityLog.id))
    .limit(SECURITY_LOG_READ_LIMIT);
  return rows;
}

// --- Admins and claim links --------------------------------------------------------------------

/** The admin members of a group, longest first. */
export async function adminsOf(db: Pick<Database, 'select'>, groupId: string): Promise<string[]> {
  const rows = await db
    .select({ memberId: groupAdmins.memberId })
    .from(groupAdmins)
    .where(eq(groupAdmins.groupId, groupId))
    .orderBy(asc(groupAdmins.since), asc(groupAdmins.memberId));
  return rows.map((r) => r.memberId);
}

/**
 * Keeps the admin rule after a link change: a member that is not linked is never admin, and a
 * group with links and no admin gets its longest linked member.
 */
export async function settleAdmins(tx: Transaction, groupId: string, date: string): Promise<void> {
  const links = await linksOfGroup(tx, groupId);
  const linked = new Set(links.map((l) => l.memberId));
  for (const memberId of await adminsOf(tx, groupId)) {
    if (linked.has(memberId)) continue;
    await tx.delete(groupAdmins).where(memberRow(groupAdmins, groupId, memberId));
    await logSecurity(tx, { groupId, memberId, date, kind: 'admin_left' }, null);
  }
  const first = links[0];
  if (first !== undefined && (await adminsOf(tx, groupId)).length === 0) {
    await tx.insert(groupAdmins).values({ groupId, memberId: first.memberId, since: date });
    await logSecurity(tx, { groupId, memberId: first.memberId, date, kind: 'admin_added' }, null);
  }
}

/** Refused unless `actor` is an admin of the group. */
export async function assertAdmin(tx: Transaction, groupId: string, actor: string | null) {
  if (actor === null || !(await adminsOf(tx, groupId)).includes(actor)) refuse('not_admin');
  return actor;
}

/** Stores the claim link of a free member, replacing an open one. */
export async function putClaim(
  tx: Transaction,
  claim: { groupId: string; memberId: string; codeHash: Uint8Array; now: Date },
): Promise<void> {
  if (await isLinked(tx, claim.groupId, claim.memberId)) refuse('member_linked');
  const expiresAt = new Date(claim.now.getTime() + CLAIM_LINK_TTL_MS);
  await tx
    .insert(memberClaims)
    .values({ ...claim, expiresAt })
    .onConflictDoUpdate({
      target: [memberClaims.groupId, memberClaims.memberId],
      set: { codeHash: claim.codeHash, expiresAt },
    });
}

/** Uses a claim link once: true when `codeHash` is the member's open code. */
export async function takeClaim(
  tx: Transaction,
  claim: { groupId: string; memberId: string; codeHash: Uint8Array; now: Date },
): Promise<boolean> {
  const [row] = await tx
    .delete(memberClaims)
    .where(memberRow(memberClaims, claim.groupId, claim.memberId))
    .returning({ codeHash: memberClaims.codeHash, expiresAt: memberClaims.expiresAt });
  if (row === undefined) return false;
  const good = tokenHashesEqual(row.codeHash, claim.codeHash) && row.expiresAt > claim.now;
  // A wrong code must not burn the real one: put it back.
  if (!good) await tx.insert(memberClaims).values({ ...claim, ...row });
  return good;
}

/** Makes another linked member an admin. */
export async function addAdmin(tx: Transaction, groupId: string, memberId: string, date: string) {
  if (!(await isLinked(tx, groupId, memberId))) refuse('not_linked');
  await tx.insert(groupAdmins).values({ groupId, memberId, since: date }).onConflictDoNothing();
}

/** An admin steps down, when another admin stays. */
export async function leaveAdmin(tx: Transaction, groupId: string, memberId: string) {
  const admins = await adminsOf(tx, groupId);
  if (!admins.includes(memberId)) refuse('not_admin');
  if (admins.length < 2) refuse('last_admin');
  await tx.delete(groupAdmins).where(memberRow(groupAdmins, groupId, memberId));
}

// --- Resets ------------------------------------------------------------------------------------

/** A reset as every link holder sees it, in wire shape. */
export interface ResetView {
  kind: 'vote' | 'timed';
  started_on: string;
  needed: number;
  voters: string[];
  due_at: string | null;
}

/** The resets of a group in progress, by member. */
export async function resetsOfGroup(
  db: Pick<Database, 'select'>,
  groupId: string,
): Promise<Map<string, ResetView>> {
  const rows = await db.select().from(memberResets).where(eq(memberResets.groupId, groupId));
  if (rows.length === 0) return new Map();
  const votes = await db
    .select()
    .from(memberResetVotes)
    .where(eq(memberResetVotes.groupId, groupId))
    .orderBy(asc(memberResetVotes.voterMemberId));
  return new Map(
    rows.map((r) => [
      r.memberId,
      {
        kind: r.kind === 'timed' ? 'timed' : 'vote',
        started_on: r.startedOn,
        needed: r.needed,
        voters: votes.filter((v) => v.memberId === r.memberId).map((v) => v.voterMemberId),
        due_at: r.dueAt?.toISOString() ?? null,
      },
    ]),
  );
}

/** Drops the reset of a member, if any. */
export async function dropReset(tx: Transaction, groupId: string, memberId: string) {
  await tx.delete(memberResets).where(memberRow(memberResets, groupId, memberId));
}

export async function readReset(tx: Transaction, groupId: string, memberId: string) {
  const [row] = await tx
    .select()
    .from(memberResets)
    .where(memberRow(memberResets, groupId, memberId));
  return row;
}

/** One reset action. `acting` is the member the request's account is linked to, or null. */
interface ResetInput {
  groupId: string;
  memberId: string;
  acting: string | null;
  now: Date;
  date: string;
}

/** Adds one vote, and starts the wait once the votes are in (only that once). */
async function addVote(tx: Transaction, input: ResetInput, voter: string, needed: number) {
  const { groupId, memberId, now } = input;
  const added = await tx
    .insert(memberResetVotes)
    .values({ groupId, memberId, voterMemberId: voter })
    .onConflictDoNothing()
    .returning({ voter: memberResetVotes.voterMemberId });
  if (added.length === 0) refuse('voted');
  const votes = await tx
    .select({ voter: memberResetVotes.voterMemberId })
    .from(memberResetVotes)
    .where(memberRow(memberResetVotes, groupId, memberId));
  if (votes.length < needed) return;
  await tx
    .update(memberResets)
    .set({ dueAt: new Date(now.getTime() + MEMBER_RESET_VOTE_WAIT_HOURS * HOUR_MS) })
    .where(and(memberRow(memberResets, groupId, memberId), isNull(memberResets.dueAt)));
}

/**
 * The members that may vote on a reset of `memberId` started on `startedOn`: the other members
 * linked on an earlier day. A member linked once the reset started (or on its day) never counts,
 * so new links cannot outvote the ones that were there (Fable review, A1).
 */
function resetVoters(
  links: readonly { memberId: string; linkedOn: string }[],
  memberId: string,
  startedOn: string,
): string[] {
  return links
    .filter((l) => l.memberId !== memberId && l.linkedOn < startedOn)
    .map((l) => l.memberId);
}

/** Starts a reset of a linked member. A starter who may vote, votes. */
export async function startReset(tx: Transaction, input: ResetInput): Promise<void> {
  const { groupId, memberId, acting, now } = input;
  const links = await linksOfGroup(tx, groupId);
  if (!links.some((l) => l.memberId === memberId)) refuse('not_linked');
  if ((await readReset(tx, groupId, memberId)) !== undefined) refuse('exists');
  const others = resetVoters(links, memberId, input.date);
  const vote = others.length >= MIN_VOTERS;
  const needed = vote ? Math.floor(others.length / 2) + 1 : 0;
  const timedDue = new Date(now.getTime() + MEMBER_RESET_TIMED_WAIT_DAYS * 24 * HOUR_MS);
  await tx.insert(memberResets).values({
    groupId,
    memberId,
    kind: vote ? 'vote' : 'timed',
    needed,
    startedOn: input.date,
    dueAt: vote ? null : timedDue,
  });
  if (vote && acting !== null && others.includes(acting)) await addVote(tx, input, acting, needed);
}

/** Records the vote of the acting member: another member linked before the reset started. */
export async function voteReset(tx: Transaction, input: ResetInput): Promise<void> {
  const { groupId, memberId, acting } = input;
  const reset = (await readReset(tx, groupId, memberId)) ?? refuse('none');
  if (reset.kind !== 'vote' || acting === null || acting === memberId) refuse('not_voter');
  const links = await linksOfGroup(tx, groupId);
  if (!resetVoters(links, memberId, reset.startedOn).includes(acting)) refuse('not_voter');
  if (reset.dueAt === null) await addVote(tx, input, acting, reset.needed);
}

/** Cancels a reset: only the owner of the member. */
export async function cancelReset(tx: Transaction, input: ResetInput): Promise<void> {
  if (input.acting !== input.memberId) refuse('not_owner');
  const removed = await tx
    .delete(memberResets)
    .where(memberRow(memberResets, input.groupId, input.memberId))
    .returning({ memberId: memberResets.memberId });
  if (removed.length === 0) refuse('none');
}
