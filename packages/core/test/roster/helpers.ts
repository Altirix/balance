import type { MemberPeriod } from '@balance/schema';
import fc from 'fast-check';
import {
  isActiveIn,
  leavePeriods,
  rejoinPeriods,
  RosterError,
  type MemberRecord,
  type RosterSource,
} from '../../src/index';
import { KIND, uid } from '../projection/builders';

const DAY_MS = 86_400_000;

/** Day 0 of the roster tests: 2027-01-01. */
export const BASE_DAY = Date.UTC(2027, 0, 1) / DAY_MS;

/** Date `n` days after 2027-01-01 (negative values go back). */
export function dateAt(n: number): string {
  return new Date((BASE_DAY + n) * DAY_MS).toISOString().slice(0, 10);
}

/** The date after `date`. */
export function dayAfter(date: string): string {
  return dateAt(dayIndex(date) + 1);
}

/** Freezes a value and everything it holds, so any write to it throws (modules are strict). */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}

/** Number of days from 2027-01-01 to `date`. */
export function dayIndex(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS - BASE_DAY;
}

/** One leave or rejoin attempt. The date is the cursor plus `gap`; a negative gap goes back. */
export interface PeriodOp {
  readonly kind: 'leave' | 'rejoin';
  readonly gap: number;
}

/** First join day, then attempts that may be refused (leave before join, overlap, and so on). */
export interface PeriodProgram {
  readonly join: number;
  readonly ops: readonly PeriodOp[];
}

export const periodProgram: fc.Arbitrary<PeriodProgram> = fc.record({
  join: fc.integer({ min: -30, max: 120 }),
  ops: fc.array(
    fc.record({
      kind: fc.constantFrom('leave', 'rejoin') as fc.Arbitrary<PeriodOp['kind']>,
      gap: fc.integer({ min: -4, max: 40 }),
    }),
    { maxLength: 8 },
  ),
});

/** What one attempt did: the periods before, and after or the refusal code. */
export interface PeriodStep {
  readonly op: PeriodOp;
  readonly date: string;
  readonly before: readonly MemberPeriod[];
  readonly after: readonly MemberPeriod[] | null;
  readonly code: string | null;
}

const EXPECTED_REFUSALS = new Set([
  'NO_OPEN_PERIOD',
  'LEAVE_BEFORE_JOIN',
  'ALREADY_ACTIVE',
  'PERIODS_OVERLAP',
  'TOO_MANY_PERIODS',
]);

/** Runs a program with `leavePeriods` and `rejoinPeriods`. Refusals are recorded, not thrown. */
export function runPeriodProgram(program: PeriodProgram): {
  steps: PeriodStep[];
  final: MemberPeriod[];
} {
  let periods: MemberPeriod[] = deepFreeze([{ join_date: dateAt(program.join), leave_date: null }]);
  let cursor = program.join;
  const steps: PeriodStep[] = [];
  for (const op of program.ops) {
    cursor += op.gap;
    const date = dateAt(cursor);
    const before = periods; // frozen: a call that writes to its input throws
    try {
      const after = op.kind === 'leave' ? leavePeriods(before, date) : rejoinPeriods(before, date);
      steps.push({ op, date, before, after, code: null });
      periods = deepFreeze(after);
    } catch (error) {
      if (!(error instanceof RosterError) || !EXPECTED_REFUSALS.has(error.code)) throw error;
      steps.push({ op, date, before, after: null, code: error.code });
    }
  }
  return { steps, final: periods };
}

/** A roster member for the state tests. */
export interface RosterMember {
  readonly id: string;
  readonly periods: readonly MemberPeriod[];
  readonly archived: boolean;
}

/** 1 to 6 members, each with periods from a leave and rejoin program, a few archived. */
export const rosterMembers: fc.Arbitrary<RosterMember[]> = fc
  .array(fc.record({ program: periodProgram, archived: fc.boolean() }), {
    minLength: 1,
    maxLength: 6,
  })
  .map((rows) =>
    rows.map((r, i) => ({
      id: uid(KIND.member, i + 1),
      periods: runPeriodProgram(r.program).final,
      archived: r.archived && i % 3 === 2,
    })),
  );

/** A day number inside and around the roster window. */
export const dayNumber: fc.Arbitrary<number> = fc.integer({ min: -60, max: 400 });

/** The part of a projection state that the roster reads, built from plain members. */
export function rosterState(members: readonly RosterMember[]): RosterSource {
  const records = members.map(
    (m) =>
      ({
        id: m.id,
        version: 1,
        lastSeq: 1,
        lastEventId: uid(KIND.event, 1),
        conflict: false,
        batchId: null,
        data: { name: m.id, periods: m.periods, payment_handles: [] },
        archived: m.archived,
        archiveReason: m.archived ? 'manual' : null,
      }) as unknown as MemberRecord,
  );
  return { members: Object.fromEntries(records.map((r) => [r.id, r])) };
}

/** Independent reference for "active on date": a plain scan over the periods. */
export function referenceActive(member: RosterMember, date: string): boolean {
  if (member.archived) return false;
  return member.periods.some(
    (p) => p.join_date <= date && (p.leave_date === null || date <= p.leave_date),
  );
}

/** Days from `start` to `end`, both inclusive, on which the periods are active (section 6.4). */
export function activeDaysIn(periods: readonly MemberPeriod[], start: string, end: string): number {
  let count = 0;
  for (let d = Date.parse(`${start}T00:00:00Z`); d <= Date.parse(`${end}T00:00:00Z`); d += DAY_MS) {
    if (isActiveIn(periods, new Date(d).toISOString().slice(0, 10))) count += 1;
  }
  return count;
}
