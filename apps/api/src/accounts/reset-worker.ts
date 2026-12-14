import { asc, eq, lte } from 'drizzle-orm';
import { ClientEvent, newId, SYSTEM_DEVICE_ID } from '@balance/schema';
import type { Database } from '../db/client';
import { appendInTransaction, SERVER_CALLER } from '../db/event-store';
import { notifyGroupChanged } from '../db/head-notify';
import { afterUnlink, deleteLink, readReset } from '../db/member-access';
import { groups, memberResets } from '../db/schema/index';
import type { GroupStateLoader } from '../sync/state-loader';

/** The `member.updated` from author "system" that clears the payment details of a member. */
function clearHandles(
  groupId: string,
  memberId: string,
  member: { version: number; data: { name: string } },
  now: Date,
) {
  return ClientEvent.parse({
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
}

/**
 * Finishes resets that are due (the worker): clears the member's payment details, unlinks it, in
 * one group transaction. Returns how many finished. A deleted group is skipped; its purge removes
 * the reset.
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
      if (reset?.dueAt == null || reset.dueAt > now) return null;
      const { state } = await loader.load(tx, groupId, group.headSeq);
      const member = state.members[memberId];
      let loaded = null;
      if (member !== undefined && member.data.payment_handles.length > 0) {
        const event = clearHandles(groupId, memberId, member, now);
        const options = { loader, caller: SERVER_CALLER, allowSystemAuthor: true };
        loaded = (await appendInTransaction(tx, groupId, [event], options)).loaded;
      }
      await deleteLink(tx, { groupId, memberId, accountId: null });
      const date = now.toISOString().slice(0, 10);
      await afterUnlink(tx, { groupId, memberId, date, kind: 'reset_done' }, null);
      await notifyGroupChanged(tx, groupId);
      return { loaded };
    });
    if (done === null) continue;
    if (done.loaded !== null) loader.remember(groupId, done.loaded);
    finished += 1;
  }
  return finished;
}
