import { MAX_MEMBER_PERIODS } from '@balance/schema';

/** Most active periods one member can have (schema `MemberPeriods`). */
export const ROSTER_MAX_PERIODS = MAX_MEMBER_PERIODS;

/** Fewest active periods one member can have: a member always has a join date (F06-A1). */
export const ROSTER_MIN_PERIODS = 1;
