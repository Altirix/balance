import {
  MAX_RATE_LENGTH,
  MAX_RATE_LOOKBACK_DAYS,
  MAX_RATE_POWER_OF_TEN,
  MAX_RATE_SIGNIFICANT_DIGITS,
  MIN_RATE_POWER_OF_TEN,
} from '@balance/schema';

/** Most significant digits of a stored rate (04 Algorithms section 4.2). */
export const FX_RATE_SIGNIFICANT_DIGITS = MAX_RATE_SIGNIFICANT_DIGITS;

/** Largest length of a rate string. */
export const FX_RATE_MAX_LENGTH = MAX_RATE_LENGTH;

/** A usable rate is at least 10 to this power. */
export const FX_RATE_MIN_POWER_OF_TEN = MIN_RATE_POWER_OF_TEN;

/** A usable rate is below 10 to this power. */
export const FX_RATE_MAX_POWER_OF_TEN = MAX_RATE_POWER_OF_TEN;

/** Most days that `lockRate` looks back from the expense date (D12). */
export const FX_LOOKBACK_DAYS = MAX_RATE_LOOKBACK_DAYS;

/** The rate of a currency against itself (04 Algorithms section 4.2). */
export const SAME_CURRENCY_RATE = '1';
