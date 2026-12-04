import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { activeDaysIn } from '../../src/index';
import { dayToIso } from '../support/arbitraries';
import { fcParams } from '../support/fc-config';
import { activeDaysIn as dayLoop } from './helpers';

/** Non-overlapping periods from sorted cut points; the last may be open. */
const periods = fc
  .tuple(
    fc.uniqueArray(fc.integer({ min: 0, max: 400 }), { minLength: 0, maxLength: 6 }),
    fc.boolean(),
  )
  .map(([cuts, open]) => {
    const sorted = [...cuts].sort((a, b) => a - b);
    const out: { join_date: string; leave_date: string | null }[] = [];
    for (let i = 0; i + 1 < sorted.length; i += 2) {
      out.push({
        join_date: dayToIso(sorted[i] as number),
        leave_date: dayToIso(sorted[i + 1] as number),
      });
    }
    if (open && sorted.length % 2 === 1) {
      out.push({ join_date: dayToIso(sorted.at(-1) as number), leave_date: null });
    }
    return out;
  });

describe('activeDaysIn (04 Algorithms section 6.4)', () => {
  it('counts the worked example: 22 of 31 days in July', () => {
    const periods = [{ join_date: '2027-07-10', leave_date: null }];
    expect(activeDaysIn(periods, { start: '2027-07-01', end: '2027-07-31' })).toBe(22);
  });

  it('is 0 for no periods and for periods outside the range', () => {
    expect(activeDaysIn([], { start: '2027-07-01', end: '2027-07-31' })).toBe(0);
    const old = [{ join_date: '2026-01-01', leave_date: '2026-02-01' }];
    expect(activeDaysIn(old, { start: '2027-07-01', end: '2027-07-31' })).toBe(0);
  });

  it('equals a day by day count, both ends inclusive', () => {
    fc.assert(
      fc.property(
        periods,
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 0, max: 120 }),
        (p, a, len) => {
          const range = { start: dayToIso(a), end: dayToIso(a + len) };
          expect(activeDaysIn(p, range)).toBe(dayLoop(p, range.start, range.end));
        },
      ),
      fcParams(),
    );
  });
});
