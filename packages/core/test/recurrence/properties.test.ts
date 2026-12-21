import fc from 'fast-check';
import { MAX_RECURRING_CATCH_UP } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  dueOccurrences,
  dueOccurrencesOn,
  nextOccurrence,
  occurrenceDate,
  occurrenceIndex,
  type RecurrenceRule,
} from '../../src/recurrence';
import { localDate } from '../../src/calendar';
import { fcParams } from '../support/fc-config';
import { runs } from './helpers';

const DAY_MS = 86_400_000;
const FIRST_DAY = Date.UTC(2000, 0, 1) / DAY_MS;
const LAST_DAY = Date.UTC(2100, 11, 31) / DAY_MS;

function dateOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function dayOf(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / DAY_MS;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** A date between two day numbers. */
const dateBetween = (from: number, to: number) => fc.integer({ min: from, max: to }).map(dateOf);

/** Any valid rule; anchors leave room for runs before the last schema year. */
const ruleArb: fc.Arbitrary<RecurrenceRule> = fc
  .record({
    frequency: fc.constantFrom('daily', 'weekly', 'monthly', 'yearly') as fc.Arbitrary<
      RecurrenceRule['frequency']
    >,
    anchorDay: fc.integer({ min: FIRST_DAY, max: LAST_DAY - 400 }),
    day_of_month: fc.option(fc.integer({ min: 1, max: 31 }), { nil: null }),
    interval: fc.integer({ min: 1, max: 4 }),
    endOffset: fc.option(fc.integer({ min: 0, max: 20_000 }), { nil: null }),
    count: fc.option(fc.integer({ min: 1, max: 60 }), { nil: null }),
  })
  .map(({ anchorDay, endOffset, ...r }) => ({
    frequency: r.frequency,
    anchor_date: dateOf(anchorDay),
    day_of_month: r.day_of_month,
    interval: r.interval,
    count: r.count,
    end_date: endOffset === null ? null : dateOf(Math.min(anchorDay + endOffset, LAST_DAY)),
  }));

/** A rule with a "today" up to about 30 years after the anchor. */
const ruleAndToday = ruleArb.chain((r) =>
  fc.tuple(
    fc.constant(r),
    dateBetween(
      Math.max(FIRST_DAY, dayOf(r.anchor_date) - 40),
      Math.min(dayOf(r.anchor_date) + 11_000, LAST_DAY),
    ),
  ),
);

/** Every due run from the start, or null when the cap would cut it. */
function fullSequence(r: RecurrenceRule, today: string): readonly string[] | null {
  const all = dueOccurrencesOn({ rule: r, lastPosted: null, today });
  return all.truncated ? null : all.due;
}

describe('recurrence properties', () => {
  it('runs strictly increase, so no run repeats; index and date agree', () => {
    fc.assert(
      fc.property(ruleArb, (r) => {
        const dates = runs(r, MAX_RECURRING_CATCH_UP);
        for (let i = 1; i < dates.length; i += 1) {
          expect((dates[i - 1] as string) < (dates[i] as string)).toBe(true);
        }
        for (let i = 0; i < dates.length; i += 1) {
          expect(occurrenceDate(r, i)).toBe(dates[i]);
          expect(occurrenceIndex(r, dates[i] as string)).toBe(i);
        }
        expect(new Set(dates).size).toBe(dates.length);
        for (const d of dates) {
          expect(d >= r.anchor_date).toBe(true);
          expect(r.end_date === null || d <= r.end_date).toBe(true);
        }
        expect(dates.length).toBeLessThanOrEqual(r.count ?? Infinity);
      }),
      fcParams(),
    );
  });

  it('P23: monthly and yearly runs fall on min(target day, days in month)', () => {
    fc.assert(
      fc.property(ruleArb, (r) => {
        const anchorDay = Number(r.anchor_date.slice(8));
        const every = { daily: 1, weekly: 7, monthly: null, yearly: null }[r.frequency];
        const target = every !== null ? anchorDay : (r.day_of_month ?? anchorDay);
        const dates = runs(r, 60);
        const anchorMonth = Number(r.anchor_date.slice(5, 7));
        for (const d of every !== null ? dates : []) {
          expect((dayOf(d) - dayOf(r.anchor_date)) % ((every ?? 1) * (r.interval ?? 1))).toBe(0);
        }
        for (const d of every !== null ? [] : dates) {
          const [y, m, day] = d.split('-').map(Number) as [number, number, number];
          expect(day).toBe(Math.min(target, daysInMonth(y, m)));
          // A yearly rule stays in the month of its anchor.
          expect(r.frequency !== 'yearly' || m === anchorMonth).toBe(true);
        }
      }),
      fcParams(),
    );
  });

  it('P24: catch-up from any posted run equals the tail of the full sequence', () => {
    fc.assert(
      fc.property(ruleAndToday, fc.nat(), ([r, today], pick) => {
        const full = fullSequence(r, today);
        fc.pre(full !== null && full.length > 0);
        const seq = full as readonly string[];
        const i = pick % seq.length;
        const tail = dueOccurrencesOn({ rule: r, lastPosted: seq[i] as string, today });
        expect(tail.due).toEqual(seq.slice(i + 1));
      }),
      fcParams(),
    );
  });

  it('P24: catch-up after any date equals the runs after it', () => {
    fc.assert(
      fc.property(ruleAndToday, fc.integer({ min: -60, max: 11_000 }), ([r, today], offset) => {
        const full = fullSequence(r, today);
        fc.pre(full !== null);
        const after = dateOf(
          Math.max(FIRST_DAY, Math.min(dayOf(r.anchor_date) + offset, LAST_DAY)),
        );
        const tail = dueOccurrencesOn({ rule: r, lastPosted: after, today });
        expect(tail.due).toEqual((full as readonly string[]).filter((d) => d > after));
        const next = nextOccurrence(r, after);
        // The next run is the first due one, when one is due.
        expect(tail.due.length === 0 || next === tail.due[0]).toBe(true);
      }),
      fcParams(),
    );
  });

  it('P25: a worker with a small cap posts every run once, and a second run posts nothing', () => {
    fc.assert(
      fc.property(ruleAndToday, fc.integer({ min: 1, max: 7 }), ([r, today], limit) => {
        const full = fullSequence(r, today);
        fc.pre(full !== null);
        const posted: string[] = [];
        let lastPosted: string | null = null;
        let nextDue: string | null = null;
        for (let tick = 0; tick < 1000; tick += 1) {
          const result = dueOccurrencesOn({ rule: r, lastPosted, nextDue, today, limit });
          posted.push(...result.due);
          lastPosted = result.due.at(-1) ?? lastPosted;
          nextDue = result.nextDue;
          if (!result.truncated) break;
        }
        expect(posted).toEqual(full);
        expect(dueOccurrencesOn({ rule: r, lastPosted, today }).due).toEqual([]);
      }),
      fcParams(),
    );
  });

  it('the instant only matters through its local date (DST and zones)', () => {
    const zones = ['Europe/London', 'America/New_York', 'Pacific/Apia', 'Asia/Kolkata', 'UTC'];
    fc.assert(
      fc.property(
        ruleArb,
        fc.integer({ min: Date.UTC(2001, 0, 1), max: Date.UTC(2099, 11, 1) }),
        fc.constantFrom(...zones),
        (r, now, timeZone) => {
          const today = localDate(timeZone, now);
          const viaNow = dueOccurrences({ rule: r, lastPosted: null, now, timeZone, limit: 20 });
          expect(viaNow).toEqual(dueOccurrencesOn({ rule: r, lastPosted: null, today, limit: 20 }));
        },
      ),
      fcParams(),
    );
  });
});
