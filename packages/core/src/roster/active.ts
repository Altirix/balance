import type { MemberId, Split } from '@balance/schema';
import { compareMemberIds } from '../money/allocate';
import type { MemberRecord, ProjectionState } from '../projection/state';
import { requireIsoDate } from './dates';
import { isActiveIn } from './periods';

/** The part of the projection that the roster reads. */
export type RosterSource = Pick<ProjectionState, 'members'>;

/**
 * True when the member is active on `date`, a calendar date in the group time zone (D14, G6).
 * An archived member (D30, manual archive) is never active: it is kept only for history.
 */
export function isMemberActiveOn(member: MemberRecord, date: string): boolean {
  return !member.archived && isActiveIn(member.data.periods, date);
}

/** IDs of the members active on `date`, in canonical member order (G5). */
export function activeMemberIds(state: RosterSource, date: string): string[] {
  requireIsoDate(date);
  return Object.values(state.members)
    .filter((m) => isMemberActiveOn(m, date))
    .map((m) => m.id)
    .sort(compareMemberIds);
}

/** Default participants of a new expense (D15, 04 Algorithms section 6.2, no preset). */
export interface DefaultParticipants {
  /** The expense date the roster was read for. */
  readonly date: string;
  /** Members active on `date`, in canonical member order (G5). */
  readonly memberIds: readonly string[];
  /** Equal split among `memberIds`, or null when nobody is active on `date`. */
  readonly split: Split | null;
}

/**
 * Default participants for a new expense on `date` without a preset: the members active on
 * that date with an equal split (D15). The user can edit them before save. With a preset, pass
 * `memberIds` to the preset rescale instead (04 Algorithms sections 6.2 and 6.3).
 */
export function defaultParticipants(state: RosterSource, date: string): DefaultParticipants {
  const memberIds = activeMemberIds(state, date);
  const split: Split | null =
    memberIds.length === 0
      ? null
      : {
          method: 'equal',
          inputs: { participants: memberIds.map((id) => ({ member_id: id as MemberId })) },
        };
  return { date, memberIds, split };
}

/** The parts of an expense that name members on a date. */
export interface DatedMemberLines {
  readonly expense_date: string;
  readonly payers: readonly { readonly member_id: string }[];
  readonly shares: readonly { readonly member_id: string }[];
}

/**
 * Members that an expense names (payer or share line) who are not active on its date, in
 * canonical member order. Allowed: the UI warns (04 Algorithms section 6.5). Unknown member IDs
 * are left out; the projection rejects them (I06).
 */
export function inactiveMembersIn(state: RosterSource, expense: DatedMemberLines): string[] {
  requireIsoDate(expense.expense_date);
  const ids = new Set([...expense.payers, ...expense.shares].map((l) => l.member_id));
  return [...ids]
    .filter((id) => {
      const member = state.members[id];
      return member !== undefined && !isMemberActiveOn(member, expense.expense_date);
    })
    .sort(compareMemberIds);
}
