import { IsoDate } from '@balance/schema';
import { RosterError } from './errors';

/**
 * Throws `DATE_INVALID` unless `date` is a calendar date `YYYY-MM-DD` that the schema accepts.
 * Roster dates are local dates of the group time zone (G6, D28), so they compare as strings.
 */
export function requireIsoDate(date: string, memberId: string | null = null): void {
  if (!IsoDate.safeParse(date).success) {
    throw new RosterError('DATE_INVALID', `${JSON.stringify(date)} is not a date`, memberId);
  }
}
