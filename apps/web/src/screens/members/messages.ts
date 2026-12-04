import { RosterError } from '@balance/core';
import { MAX_MEMBER_PERIODS } from '@balance/schema';
import { t } from '../../i18n';

/** Clear message for a `RosterError` code. Other errors give a general failure message. */
export function rosterMessage(error: unknown): string {
  const e = t.members.errors;
  if (!(error instanceof RosterError)) return t.members.detail.errorFailed;
  return error.code === 'TOO_MANY_PERIODS'
    ? e.TOO_MANY_PERIODS(MAX_MEMBER_PERIODS)
    : e[error.code];
}
