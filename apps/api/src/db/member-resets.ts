import { and, asc, eq, isNull, lte } from 'drizzle-orm';
import {
  ClientEvent,
  MEMBER_RESET_TIMED_WAIT_DAYS,
  MEMBER_RESET_VOTE_WAIT_HOURS,
  newId,
  SYSTEM_DEVICE_ID,
} from '@balance/schema';
import type { GroupStateLoader } from '../sync/state-loader';
import { deleteLink, linksOfGroup } from './accounts';
import type { Database, Transaction } from './client';
import { appendInTransaction, SERVER_CALLER } from './event-store';
import { logSecurity, settleAdmins } from './group-admins';
import { notifyGroupChanged } from './head-notify';
import { groups, memberResets, memberResetVotes } from './schema/index';

/**
 * Member resets (D52). A reset is the way back for a member whose owner lost every passkey and the
 * recovery code, and the repair of a link that the wrong person made. It never hands the member to
 * anyone: when it is due, the member is unlinked and its payment details are cleared, so a person
 * who abused a reset gets an empty member, not a working handle.
 *
 * | Other linked members | Rule |
 * |---|---|
 * | 2 or more | votes of a majority of them, then `MEMBER_RESET_VOTE_WAIT_HOURS` |
 * | 0 or 1 | `MEMBER_RESET_TIMED_WAIT_DAYS`, no votes |
 *
 * Every vote needs the account session of the voter, so nobody can vote as an unlinked member.
 * The owner cancels with their own session.
 */

const HOUR_MS = 3_600_000;

/** Fewest other linked members for a vote. With fewer, the reset waits instead. */
const MIN_VOTERS = 2;

/** Why a reset action was refused. */
export class MemberResetError extends Error {
  constructor(
    readonly reason: 'not_linked' | 'exists' | 'none' | 'not_voter' | 'not_owner' | 'voted',
  ) {
    super(`Member reset: ${reason}`);
    this.name = 'MemberResetError';
  }
}

/** A reset as every link holder sees it. */
export interface ResetView {
  kind: 'vote' | 'timed';
  startedOn: string;
  needed: number;
  voters: string[];
  dueAt: Date | null;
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
        startedOn: r.startedOn,
        needed: r.needed,
        voters: votes.filter((v) => v.memberId === r.memberId).map((v) => v.voterMemberId),
        dueAt: r.dueAt,
      },
    ]),
  );
}

async function readReset(tx: Transaction, groupId: string, memberId: string) {
  const [row] = await tx
    .select()
    .from(memberResets)
    .where(and(eq(memberResets.groupId, groupId), eq(memberResets.memberId, memberId)));
  return row;
}

/** Adds one vote, and sets the due time once the votes are in. */
async function addVote(
  tx: Transaction,
  input: { groupId: string; memberId: string; voter: string; needed: number; now: Date },
): Promise<void> {
  const added = await tx
    .insert(memberResetVotes)
    .values({ groupId: input.groupId, memberId: input.memberId, voterMemberId: input.voter })
    .onConflictDoNothing()
    .returning({ voter: memberResetVotes.voterMemberId });
  if (added.length === 0) throw new MemberResetError('voted');
  const votes = await tx
    .select({ voter: memberResetVotes.voterMemberId })
    .from(memberResetVotes)
    .where(
      and(
        eq(memberResetVotes.groupId, input.groupId),
        eq(memberResetVotes.memberId, input.memberId),
      ),
    );
  if (votes.length >= input.needed) {
    await tx
      .update(memberResets)
      .set({ dueAt: new Date(input.now.getTime() + MEMBER_RESET_VOTE_WAIT_HOURS * HOUR_MS) })
      .where(
        and(
          eq(memberResets.groupId, input.groupId),
          eq(memberResets.memberId, input.memberId),
          // The wait starts with the vote that completes the count, never again.
          isNull(memberResets.dueAt),
        ),
      );
  }
}

/**
 * Starts a reset of a linked member, inside the caller's group transaction. `starter` is the member
 * the request acts as (its account session), or null. A starter who may vote, votes.
 */
export async function startReset(
  tx: Transaction,
  input: { groupId: string; memberId: string; starter: string | null; now: Date; date: string },
): Promise<void> {
  const links = await linksOfGroup(tx, input.groupId);
  if (!links.some((l) => l.memberId === input.memberId)) throw new MemberResetError('not_linked');
  if ((await readReset(tx, input.groupId, input.memberId)) !== undefined) {
    throw new MemberResetError('exists');
  }
  const others = links.filter((l) => l.memberId !== input.memberId).map((l) => l.memberId);
  const vote = others.length >= MIN_VOTERS;
  const needed = vote ? Math.floor(others.length / 2) + 1 : 0;
  await tx.insert(memberResets).values({
    groupId: input.groupId,
    memberId: input.memberId,
    kind: vote ? 'vote' : 'timed',
    needed,
    startedOn: input.date,
    dueAt: vote
      ? null
      : new Date(input.now.getTime() + MEMBER_RESET_TIMED_WAIT_DAYS * 24 * HOUR_MS),
  });
  if (vote && input.starter !== null && others.includes(input.starter)) {
    await addVote(tx, { ...input, voter: input.starter, needed });
  }
}

/** Records the vote of `voter` (the member the request acts as), inside the group transaction. */
export async function voteReset(
  tx: Transaction,
  input: { groupId: string; memberId: string; voter: string | null; now: Date },
): Promise<void> {
  const reset = await readReset(tx, input.groupId, input.memberId);
  if (reset === undefined) throw new MemberResetError('none');
  if (reset.kind !== 'vote' || input.voter === null || input.voter === input.memberId) {
    throw new MemberResetError('not_voter');
  }
  const links = await linksOfGroup(tx, input.groupId);
  if (!links.some((l) => l.memberId === input.voter)) throw new MemberResetError('not_voter');
  if (reset.dueAt !== null) return;
  await addVote(tx, { ...input, voter: input.voter, needed: reset.needed });
}

/** Cancels a reset: only the owner of the member (`actor` is that member). */
export async function cancelReset(
  tx: Transaction,
  input: { groupId: string; memberId: string; actor: string | null },
): Promise<void> {
  if (input.actor !== input.memberId) throw new MemberResetError('not_owner');
  const removed = await tx
    .delete(memberResets)
    .where(and(eq(memberResets.groupId, input.groupId), eq(memberResets.memberId, input.memberId)))
    .returning({ memberId: memberResets.memberId });
  if (removed.length === 0) throw new MemberResetError('none');
}

/** Drops the reset of a member that its owner unlinked, inside the group transaction. */
export async function dropReset(tx: Transaction, groupId: string, memberId: string): Promise<void> {
  await tx
    .delete(memberResets)
    .where(and(eq(memberResets.groupId, groupId), eq(memberResets.memberId, memberId)));
}

/**
 * Finishes resets that are due (the worker, D52): unlinks the member, and writes a `member.updated`
 * from author "system" that clears its payment details, in one group transaction. Returns how many
 * finished. A deleted group is skipped; its purge removes the reset.
 */
export async function finishDueResets(
  db: Database,
  loader: GroupStateLoader,
  now: Date,
  limit: number,
): Promise<number> {
  const due = await db
    .select({ groupId: memberResets.groupId, memberId: memberResets.memberId })
    .from(memberResets)
    .where(lte(memberResets.dueAt, now))
    .orderBy(asc(memberResets.dueAt))
    .limit(limit);
  let finished = 0;
  for (const { groupId, memberId } of due) {
    const done = await db.transaction(async (tx) => {
      const [group] = await tx
        .select({ headSeq: groups.headSeq, deletedAt: groups.deletedAt })
        .from(groups)
        .where(eq(groups.id, groupId))
        .for('update');
      if (group === undefined || group.deletedAt !== null) return null;
      const reset = await readReset(tx, groupId, memberId);
      if (reset?.dueAt == null || reset.dueAt.getTime() > now.getTime()) return null;
      const { state } = await loader.load(tx, groupId, group.headSeq);
      const member = state.members[memberId];
      let loaded = null;
      if (member !== undefined && member.data.payment_handles.length > 0) {
        const event = ClientEvent.parse({
          id: newId(),
          group_id: groupId,
          type: 'member.updated',
          entity_type: 'member',
          entity_id: memberId,
          base_version: member.version,
          author_kind: 'system',
          author_member_id: null,
          device_id: SYSTEM_DEVICE_ID,
          batch_id: null,
          client_ts: now.toISOString(),
          schema_version: 1,
          payload: { name: member.data.name, payment_handles: [] },
        });
        const out = await appendInTransaction(tx, groupId, [event], {
          loader,
          caller: SERVER_CALLER,
          allowSystemAuthor: true,
        });
        loaded = out.loaded;
      }
      await deleteLink(tx, { groupId, memberId, accountId: null });
      await dropReset(tx, groupId, memberId);
      const date = now.toISOString().slice(0, 10);
      await logSecurity(tx, { groupId, date, kind: 'reset_done', memberId, actor: null });
      await settleAdmins(tx, groupId, date);
      await notifyGroupChanged(tx, groupId);
      return { loaded };
    });
    if (done === null) continue;
    if (done.loaded !== null) loader.remember(groupId, done.loaded);
    finished += 1;
  }
  return finished;
}
