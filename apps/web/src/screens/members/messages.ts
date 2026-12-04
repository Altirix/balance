import { RosterError } from '@balance/core';
import { MAX_MEMBER_PERIODS } from '@balance/schema';
import type { MemberStatus } from '../../features/roster';
import { formatShortDate } from '../../group/format';
import { t } from '../../i18n';

/** Clear message for a `RosterError` code. Other errors give a general failure message. */
export function rosterMessage(error: unknown): string {
  const e = t.members.errors;
  if (!(error instanceof RosterError)) return t.members.detail.errorFailed;
  return error.code === 'TOO_MANY_PERIODS' ? e.TOO_MANY_PERIODS(MAX_MEMBER_PERIODS) : e[error.code];
}

/** Text of a status, with dates in the short form. */
export function statusText(status: MemberStatus, today: string): string {
  const s = t.members.status;
  switch (status.kind) {
    case 'archived':
      return s.archived;
    case 'active':
      return status.lastDay === null
        ? s.active
        : s.activeUntil(formatShortDate(status.lastDay, today));
    case 'upcoming':
      return s.upcoming(formatShortDate(status.joins, today));
    case 'left':
      return s.left(formatShortDate(status.lastDay, today));
  }
}
