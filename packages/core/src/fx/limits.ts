import { MAX_RATE_LOOKBACK_DAYS } from '@balance/schema';

/** Most days that `lockRate` looks back from the expense date (D12). */
export const FX_LOOKBACK_DAYS = MAX_RATE_LOOKBACK_DAYS;

/** The rate of a currency against itself (04 Algorithms section 4.2). */
export const SAME_CURRENCY_RATE = '1';
