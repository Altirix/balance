import type { MemberRecord } from '@balance/core';
import { newId, type MemberPeriod } from '@balance/schema';
import { buildMemberAdded } from '../../group/events';
import { queueEvent, type Who } from '../../group/queue';
import {
  buildMemberArchived,
  buildMemberPeriodChanged,
  buildMemberRestored,
  buildMemberUpdated,
} from './events';

/** Add a member who moves in on `joinDate`: `member.added`. Returns the new member ID. */
export async function addMember(
  who: Who,
  input: { name: string; joinDate: string },
): Promise<string> {
  const memberId = newId();
  await queueEvent(who, (deviceId) =>
    buildMemberAdded({
      groupId: who.groupId,
      deviceId,
      authorMemberId: who.memberId,
      memberId,
      name: input.name,
      joinDate: input.joinDate,
    }),
  );
  return memberId;
}

/** Rename a member: `member.updated`. Payment handles stay as they are. */
export async function renameMember(who: Who, member: MemberRecord, name: string): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildMemberUpdated(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      member.id,
      member.version,
      { name, payment_handles: member.data.payment_handles },
    ),
  );
}

/** Save the full new list of active periods: `member.period_changed`. Nothing else changes. */
export async function changeMemberPeriods(
  who: Who,
  member: MemberRecord,
  periods: readonly MemberPeriod[],
): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildMemberPeriodChanged(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      member.id,
      member.version,
      periods,
    ),
  );
}

/** Archive a member: `member.archived`. The balance and the history stay. Queued like any edit. */
export async function archiveMember(who: Who, member: MemberRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildMemberArchived(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      member.id,
      member.version,
    ),
  );
}

/** Bring an archived member back: `member.restored`. Queued like any edit. */
export async function restoreMember(who: Who, member: MemberRecord): Promise<void> {
  await queueEvent(who, (deviceId) =>
    buildMemberRestored(
      { groupId: who.groupId, deviceId, authorMemberId: who.memberId },
      member.id,
      member.version,
    ),
  );
}
