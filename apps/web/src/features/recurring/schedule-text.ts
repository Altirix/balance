import type { RecurringCreatedPayload } from '@balance/schema';
import { t } from '../../i18n';

type Rule = Pick<RecurringCreatedPayload, 'frequency' | 'anchor_date' | 'day_of_month'>;

/** "1st", "2nd", "3rd", "4th", "11th", "21st". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function utcDate(iso: string): Date {
  const [y = 1970, m = 1, d = 1] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** The schedule in words: "Every month on the 1st", "Every week on Friday". */
export function describeSchedule(rule: Rule): string {
  const s = t.recurring.schedule;
  const anchor = utcDate(rule.anchor_date);
  const day = rule.day_of_month ?? anchor.getUTCDate();
  switch (rule.frequency) {
    case 'weekly': {
      const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(
        anchor,
      );
      return s.weekly(weekday);
    }
    case 'monthly':
      return day > 28 ? s.monthlyLate(ordinal(day)) : s.monthly(ordinal(day));
    case 'yearly': {
      const month = new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(
        anchor,
      );
      return s.yearly(ordinal(day), month);
    }
  }
}
