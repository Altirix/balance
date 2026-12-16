import { MAX_RECURRING_CATCH_UP, MAX_YEAR, MIN_YEAR } from '@balance/schema';

/** Largest number of due occurrences that one catch-up returns (02 Architecture section 6.2). */
export const RECURRENCE_CATCH_UP_MAX = MAX_RECURRING_CATCH_UP;

/** First year of an occurrence date: the schema date range (F6). */
export const RECURRENCE_MIN_YEAR = MIN_YEAR;

/** Last year of an occurrence date. A schedule ends when its next run falls after this year. */
export const RECURRENCE_MAX_YEAR = MAX_YEAR;
