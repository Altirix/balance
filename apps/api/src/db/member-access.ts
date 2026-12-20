import { createHash } from 'node:crypto';
import { and, asc, desc, eq, isNull, lt, type Column } from 'drizzle-orm';
import { z } from 'zod/mini';
import {
  type ClientEvent,
  GroupToken,
  MEMBER_RESET_TIMED_WAIT_DAYS,
  MEMBER_RESET_VOTE_WAIT_HOURS,
  SECURITY_LOG_KINDS,
} from '@balance/schema';
import { tokenHashesEqual } from '../auth/token';
import { refuse } from '../http/errors';
import { utcDate } from '../local-date';
import type { GroupStateLoader } from '../sync/state-loader';
import { findSession } from './accounts';
import type { Database, Transaction } from './client';
import { lockForWrite, type RequestCredentials } from './group-security';
import { notifyGroupChanged } from './head-notify';
import {
  groupAdmins,
  groupSecurityLog,
  memberClaims,
  memberLinks,
  memberResets,
  memberResetVotes,
} from './schema/index';

/** Member access (D52): a linked member is locked to its account; a reset is the way back. */

const HOUR_MS = 3_600_000;
const CLAIM_LINK_TTL_MS = 7 * 24 * HOUR_MS;
/** Fewest other linked members for a vote. With fewer, the reset waits instead. */
const MIN_VOTERS = 2;
const SECURITY_LOG_READ_LIMIT = 100;
/** Rows kept for each group: every member action adds one, and no quota counts them. */
export const SECURITY_LOG_KEPT = 1_000;

type Reader = Pick<Database, 'select'>;
export type SecurityLogKind = (typeof SECURITY_LOG_KINDS)[number];

const memberRow = (
  table: { groupId: Column; memberId: Column },
  groupId: string,
  memberId: string,
) => and(eq(table.groupId, groupId), eq(table.memberId, memberId));

/** Claim codes have 128 random bits: a fast hash is enough. */
const hashClaimCode = (code: string) =>
  new Uint8Array(createHash('sha256').update(code, 'utf8').digest());

async function linksOfGroup(db: Reader, groupId: string) {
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

function actingMember(
  links: readonly { memberId: string; accountId: string }[],
  accountId: string | null,
): string | null {
  return links.find((l) => accountId !== null && l.accountId === accountId)?.memberId ?? null;
}

async function isLinked(tx: Transaction, groupId: string, memberId: string): Promise<boolean> {
  return (await linksOfGroup(tx, groupId)).some((l) => l.memberId === memberId);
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

type LogEntry = { groupId: string; memberId: string; date: string; kind: SecurityLogKind };

/** After a member stopped being linked: drops its reset, logs it, and settles the admins. */
export async function afterUnlink(tx: Transaction, entry: LogEntry, actor: string | null) {
  await dropReset(tx, entry.groupId, entry.memberId);
  await logSecurity(tx, entry, actor);
  await settleAdmins(tx, entry.groupId, entry.date);
}

export async function linkFields(db: Reader, groupId: string, sessionHash: Uint8Array | null) {
  const accountId = sessionHash === null ? null : await findSession(db, sessionHash);
  const links = await linksOfGroup(db, groupId);
  const linked = links.length > 0;
  const resets = linked ? await resetsOfGroup(db, groupId) : null;
  return {
    member_links: links.map((l) => ({
      member_id: l.memberId,
      linked_on: l.linkedOn,
      reset: resets?.get(l.memberId) ?? null,
    })),
    acting_member_id: actingMember(links, accountId),
    admins: linked ? await adminsOf(db, groupId) : [],
  };
}

// Writing as or changing a linked member needs its account; archive, restore and periods stay open.

export interface MemberLockView {
  linked: ReadonlySet<string>;
  acting: string | null;
}

export const MEMBER_LOCKED_REASON =
  'This member is linked to an account. Only its owner can change it.';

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

/** Keeps the newest `SECURITY_LOG_KEPT` rows of the group, so a loop of actions cannot fill the disk. */
async function logSecurity(tx: Transaction, entry: LogEntry, actor: string | null) {
  const { groupId } = entry;
  await tx.insert(groupSecurityLog).values({
    groupId,
    on: entry.date,
    kind: entry.kind,
    memberId: entry.memberId,
    actorMemberId: actor,
  });
  const ofGroup = eq(groupSecurityLog.groupId, groupId);
  const oldestKept = tx
    .select({ id: groupSecurityLog.id })
    .from(groupSecurityLog)
    .where(ofGroup)
    .orderBy(desc(groupSecurityLog.id))
    .offset(SECURITY_LOG_KEPT - 1)
    .limit(1);
  await tx.delete(groupSecurityLog).where(and(ofGroup, lt(groupSecurityLog.id, oldestKept)));
}

export async function readSecurityLog(db: Reader, groupId: string) {
  return db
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
}

async function adminsOf(db: Reader, groupId: string): Promise<string[]> {
  const rows = await db
    .select({ memberId: groupAdmins.memberId })
    .from(groupAdmins)
    .where(eq(groupAdmins.groupId, groupId))
    .orderBy(asc(groupAdmins.since), asc(groupAdmins.memberId));
  return rows.map((r) => r.memberId);
}

/** An unlinked member is never admin; with links and no admin, the longest linked one is. */
async function settleAdmins(tx: Transaction, groupId: string, date: string): Promise<void> {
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

async function assertAdmin(tx: Transaction, groupId: string, actor: string | null) {
  if (actor === null || !(await adminsOf(tx, groupId)).includes(actor)) refuse('not_admin');
  return actor;
}

async function takeClaim(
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

interface ResetView {
  kind: 'vote' | 'timed';
  started_on: string;
  needed: number;
  voters: string[];
  due_at: string | null;
}

async function resetsOfGroup(db: Reader, groupId: string): Promise<Map<string, ResetView>> {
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

async function dropReset(tx: Transaction, groupId: string, memberId: string) {
  await tx.delete(memberResets).where(memberRow(memberResets, groupId, memberId));
}

export async function readReset(tx: Transaction, groupId: string, memberId: string) {
  const [row] = await tx
    .select()
    .from(memberResets)
    .where(memberRow(memberResets, groupId, memberId));
  return row;
}

interface ActionInput {
  tx: Transaction;
  groupId: string;
  memberId: string;
  members: ReadonlySet<string>;
  accountId: string | null;
  acting: string | null;
  now: Date;
  date: string;
  body: unknown;
}

/** Starts the wait once the votes are in (only that once). */
async function addVote(tx: Transaction, input: ActionInput, voter: string, needed: number) {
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

/** Only members linked on an earlier day vote, so new links cannot outvote old ones (A1). */
function resetVoters(
  links: readonly { memberId: string; linkedOn: string }[],
  memberId: string,
  startedOn: string,
): string[] {
  return links
    .filter((l) => l.memberId !== memberId && l.linkedOn < startedOn)
    .map((l) => l.memberId);
}

const LinkBody = z.strictObject({ claim_code: z.optional(GroupToken) });
const ClaimLinkBody = z.strictObject({ code: GroupToken });

/** `POST /groups/:id/members/:memberId/<action>`; each returns the actor to log. */
const MEMBER_ACTIONS = {
  // Once the group has an admin, only with a claim code.
  link: {
    log: 'linked',
    async run({ tx, groupId, memberId, members, accountId, now, date, body }) {
      if (!members.has(memberId) || accountId === null) refuse('unknown');
      if ((await adminsOf(tx, groupId)).length > 0) {
        const code = LinkBody.safeParse(body).data?.claim_code;
        const claim = { groupId, memberId, now, codeHash: hashClaimCode(code ?? '') };
        if (code === undefined || !(await takeClaim(tx, claim))) refuse('claim_needed');
      }
      const inserted = await tx
        .insert(memberLinks)
        .values({ groupId, memberId, accountId, linkedOn: date })
        .onConflictDoNothing()
        .returning({ memberId: memberLinks.memberId });
      if (inserted.length === 0) refuse('member_linked');
      return memberId;
    },
  },
  unlink: {
    log: 'unlinked',
    async run({ tx, groupId, memberId, accountId }) {
      if (!(await deleteLink(tx, { groupId, memberId, accountId }))) refuse('unknown');
      await dropReset(tx, groupId, memberId);
      return memberId;
    },
  },
  // Replaces an open claim link of the member.
  'claim-link': {
    log: 'claim_link',
    async run({ tx, groupId, memberId, members, acting, now, body }) {
      const admin = await assertAdmin(tx, groupId, acting);
      const parsed = ClaimLinkBody.safeParse(body);
      if (!parsed.success || !members.has(memberId)) refuse('unknown');
      if (await isLinked(tx, groupId, memberId)) refuse('member_linked');
      const codeHash = hashClaimCode(parsed.data.code);
      const expiresAt = new Date(now.getTime() + CLAIM_LINK_TTL_MS);
      await tx
        .insert(memberClaims)
        .values({ groupId, memberId, codeHash, expiresAt })
        .onConflictDoUpdate({
          target: [memberClaims.groupId, memberClaims.memberId],
          set: { codeHash, expiresAt },
        });
      return admin;
    },
  },
  admin: {
    log: 'admin_added',
    async run({ tx, groupId, memberId, acting, date }) {
      const admin = await assertAdmin(tx, groupId, acting);
      if (!(await isLinked(tx, groupId, memberId))) refuse('not_linked');
      await tx.insert(groupAdmins).values({ groupId, memberId, since: date }).onConflictDoNothing();
      return admin;
    },
  },
  // An admin steps down, when another admin stays.
  'admin/leave': {
    log: 'admin_left',
    async run({ tx, groupId, memberId, acting }) {
      if (acting !== memberId) refuse('not_owner');
      const admins = await adminsOf(tx, groupId);
      if (!admins.includes(memberId)) refuse('not_admin');
      if (admins.length < 2) refuse('last_admin');
      await tx.delete(groupAdmins).where(memberRow(groupAdmins, groupId, memberId));
      return memberId;
    },
  },
  // Any link holder may start a reset, signed in or not. A starter who may vote, votes.
  reset: {
    log: 'reset_started',
    async run(input) {
      const { tx, groupId, memberId, acting, now, date } = input;
      const links = await linksOfGroup(tx, groupId);
      if (!links.some((l) => l.memberId === memberId)) refuse('not_linked');
      if ((await readReset(tx, groupId, memberId)) !== undefined) refuse('reset_exists');
      const others = resetVoters(links, memberId, date);
      const vote = others.length >= MIN_VOTERS;
      const needed = vote ? Math.floor(others.length / 2) + 1 : 0;
      const timedDue = new Date(now.getTime() + MEMBER_RESET_TIMED_WAIT_DAYS * 24 * HOUR_MS);
      await tx.insert(memberResets).values({
        groupId,
        memberId,
        kind: vote ? 'vote' : 'timed',
        needed,
        startedOn: date,
        dueAt: vote ? null : timedDue,
      });
      if (vote && acting !== null && others.includes(acting)) {
        await addVote(tx, input, acting, needed);
      }
      return acting;
    },
  },
  'reset/vote': {
    log: 'reset_voted',
    async run(input) {
      const { tx, groupId, memberId, acting } = input;
      const reset = (await readReset(tx, groupId, memberId)) ?? refuse('no_reset');
      if (reset.kind !== 'vote' || acting === null || acting === memberId) refuse('not_voter');
      const links = await linksOfGroup(tx, groupId);
      if (!resetVoters(links, memberId, reset.startedOn).includes(acting)) refuse('not_voter');
      if (reset.dueAt === null) await addVote(tx, input, acting, reset.needed);
      return acting;
    },
  },
  'reset/cancel': {
    log: 'reset_cancelled',
    async run({ tx, groupId, memberId, acting }) {
      if (acting !== memberId) refuse('not_owner');
      const removed = await tx
        .delete(memberResets)
        .where(memberRow(memberResets, groupId, memberId))
        .returning({ memberId: memberResets.memberId });
      if (removed.length === 0) refuse('no_reset');
      return acting;
    },
  },
} satisfies Record<
  string,
  { log: SecurityLogKind; run: (a: ActionInput) => Promise<string | null> }
>;

export type MemberActionName = keyof typeof MEMBER_ACTIONS;

/** Credentials are checked again under the row lock (R2). */
export async function runMemberAction(
  db: Database,
  loader: GroupStateLoader,
  name: MemberActionName,
  input: {
    groupId: string;
    memberId: string;
    credentials: RequestCredentials;
    accountId: string | null;
    now: Date;
    body: unknown;
  },
): Promise<void> {
  const { groupId, memberId, now } = input;
  const date = utcDate(now);
  const action = MEMBER_ACTIONS[name];
  await db.transaction(async (tx) => {
    const row = await lockForWrite(tx, groupId, input.credentials);
    const { state } = await loader.load(tx, groupId, row.headSeq);
    const members = new Set(Object.keys(state.members));
    const acting = actingMember(await linksOfGroup(tx, groupId), input.accountId);
    const actor = await action.run({ ...input, tx, members, acting, date });
    await logSecurity(tx, { groupId, memberId, date, kind: action.log }, actor);
    await settleAdmins(tx, groupId, date);
    await notifyGroupChanged(tx, groupId);
  });
}
