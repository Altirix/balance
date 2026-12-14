import { RosterError } from '@balance/core';
import { MAX_MEMBER_NAME_LENGTH, MAX_MEMBER_PERIODS, normalizeLabel } from '@balance/schema';
import { lookAlikeMember, type MemberStatus } from '../../features/roster';
import { nameProblem } from '../../group/name-check';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

/** Clear message for a `RosterError` code. Other errors give a general failure message. */
export function rosterMessage(error: unknown): string {
  const e = t.members.errors;
  if (!(error instanceof RosterError)) return t.common.changeNotSaved;
  return error.code === 'TOO_MANY_PERIODS' ? e.TOO_MANY_PERIODS(MAX_MEMBER_PERIODS) : e[error.code];
}

/** Text of a status, with dates in the short form. */
export function statusText(status: MemberStatus, today: string): string {
  const s = t.members.status;
  switch (status.kind) {
    case 'archived':
      return t.common.archived;
    case 'active':
      return status.lastDay === null
        ? t.common.active
        : s.activeUntil(formatShortDate(status.lastDay, today));
    case 'upcoming':
      return s.upcoming(formatShortDate(status.joins, today));
    case 'left':
      return s.left(formatShortDate(status.lastDay, today));
  }
}

export interface MemberNameCheck {
  /** Why the name cannot be saved, or null when it can. */
  error: string | null;
  /** A member with a name that looks the same, to warn about, or null. */
  lookAlike: string | null;
}

/** Checks a member name against the names of the other members of the group. */
export function checkMemberName(name: string, others: readonly string[]): MemberNameCheck {
  const a = t.members.add;
  const problem = nameProblem(name, MAX_MEMBER_NAME_LENGTH);
  if (problem === 'chars') return { error: a.errorChars, lookAlike: null };
  if (problem !== null) return { error: a.errorName(MAX_MEMBER_NAME_LENGTH), lookAlike: null };
  const wanted = normalizeLabel(name).toLocaleLowerCase();
  if (others.some((x) => x.toLocaleLowerCase() === wanted)) {
    return { error: a.errorDuplicate, lookAlike: null };
  }
  return { error: null, lookAlike: lookAlikeMember(name, others) };
}
