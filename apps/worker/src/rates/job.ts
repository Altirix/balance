import { safeErrorLabel, type Database } from '@balance/api/store';
import type { Log } from '../log';
import { RateProviderError, type RateProvider, type RateSnapshot } from './provider';
import { DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR } from '@balance/schema';
import { applyBand, type BandMemory } from './band';
import { storedDates, upsertSnapshots } from './store';

/** Most days one range request covers. Time series over 90 days may be thinned by the provider. */
export const RANGE_CHUNK_DAYS = 60;
/** After the publish time on a weekday, the job asks again each tick for this long (holidays). */
export const PUBLISH_GRACE_MS = 4 * 3_600_000;
/** Default days of history the job loads at start. */
export const DEFAULT_BACKFILL_DAYS = 90;

const MS_PER_DAY = 86_400_000;

/** Time of day, in UTC, after which the provider has published today's rates. */
export interface PublishTime {
  hour: number;
  minute: number;
}

/** Settings of the rate job. */
export interface RateJobOptions {
  db: Database;
  provider: RateProvider;
  log: Log;
  /** Days of history to load at start (counted back from today, UTC). */
  backfillDays: number;
  /** After this UTC time of day the job fetches the latest rates, once for each day. */
  publishAt: PublishTime;
  /**
   * Plausibility band (S12, `rateFetch.maxDailyMoveFactor` of config/limits.json): a rate that
   * moves by more than this factor against the last stored day is not stored. Defaults to
   * `DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR`.
   */
  maxDailyMoveFactor?: number;
}

/** What one run of the job did. A code only, never response data. */
export interface RateJobReport {
  /** Rows written or confirmed from provider answers. */
  rows: number;
  /** Quotes that the plausibility band refused in this run. The previous day stays. */
  refused: number;
  /** Why the run failed, or null. The job tries again on the next run. */
  failure: string | null;
  backfilled: boolean;
  fetchedLatest: boolean;
}

/** The job: call `run(now)` on each worker tick. Never throws. */
export interface RateJob {
  run(now: Date): Promise<RateJobReport>;
}

function utcDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  return utcDate(new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY));
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function failureCode(err: unknown): string {
  return err instanceof RateProviderError ? err.message : safeErrorLabel(err);
}

/**
 * Rate fetch job (D12). Each run, in order:
 * 1. Until it has succeeded once in this process, backfill the window: read what is stored,
 *    and ask the provider for the days (one range request for each `RANGE_CHUNK_DAYS`, or day
 *    by day when the provider has no range call). Days with no publication stay absent.
 * 2. After the publish time of the day, fetch the latest rates once for each UTC day. A weekday
 *    answer older than today is asked for again each run until `PUBLISH_GRACE_MS` after the
 *    publish time, then taken as a holiday.
 * Every snapshot first passes the plausibility band (`band.ts`, S12): a quote that moves by more
 * than `maxDailyMoveFactor` against its last stored day is logged and not stored, so the previous
 * day stays. Storing is an idempotent upsert, so two workers, a restart, or a repeat change nothing. A
 * failure is logged as a code and tried again by the next run. The clock is the argument.
 */
export function createRateJob(options: RateJobOptions): RateJob {
  const { db, provider, log } = options;
  let backfilled = false;
  let latestDoneFor: string | null = null;
  const maxFactor = options.maxDailyMoveFactor ?? DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR;
  let refusedRun = 0;
  const bandMemory: BandMemory = new Map();

  /** Stores the snapshots that pass the band. Returns the rows stored. */
  async function store(snapshots: readonly RateSnapshot[], now: Date): Promise<number> {
    const band = await applyBand(db, snapshots, maxFactor, log, bandMemory);
    refusedRun += band.refused.length;
    return upsertSnapshots(db, band.snapshots, provider.name, now, provider.pinnedSources);
  }

  async function backfill(now: Date): Promise<number> {
    const to = utcDate(now);
    const from = addDays(to, -options.backfillDays);
    let rows = 0;
    if (provider.fetchRange !== undefined) {
      for (let start = from; start <= to; start = addDays(start, RANGE_CHUNK_DAYS)) {
        const end = addDays(start, RANGE_CHUNK_DAYS - 1);
        const snapshots = await provider.fetchRange(start, end < to ? end : to);
        rows += await store(snapshots, now);
      }
      return rows;
    }
    const have = new Set(await storedDates(db, provider.base, from, to));
    const seen = new Set<string>();
    for (let day = from; day <= to; day = addDays(day, 1)) {
      if (have.has(day) || seen.has(day) || isWeekend(day)) continue;
      const snapshot: RateSnapshot = await provider.fetchRates(day);
      seen.add(snapshot.date);
      rows += await store([snapshot], now);
    }
    return rows;
  }

  async function latest(now: Date): Promise<number> {
    const today = utcDate(now);
    const snapshot = await provider.fetchRates('latest');
    const rows = await store([snapshot], now);
    const publishedAt =
      Date.parse(`${today}T00:00:00Z`) +
      (options.publishAt.hour * 60 + options.publishAt.minute) * 60_000;
    if (
      snapshot.date >= today ||
      isWeekend(today) ||
      now.getTime() >= publishedAt + PUBLISH_GRACE_MS
    ) {
      latestDoneFor = today;
    }
    return rows;
  }

  return {
    async run(now) {
      const report: RateJobReport = {
        rows: 0,
        refused: 0,
        failure: null,
        backfilled: false,
        fetchedLatest: false,
      };
      try {
        if (!backfilled) {
          report.rows += await backfill(now);
          backfilled = true;
          report.backfilled = true;
          log('info', `rates backfilled: ${report.rows} rows`);
        }
        const today = utcDate(now);
        const due =
          now.getUTCHours() * 60 + now.getUTCMinutes() >=
          options.publishAt.hour * 60 + options.publishAt.minute;
        if (due && latestDoneFor !== today) {
          report.rows += await latest(now);
          report.fetchedLatest = true;
          log('info', `rates fetched: ${report.rows} rows`);
        }
      } catch (err) {
        report.failure = failureCode(err);
        log('warn', `rate fetch failed: ${report.failure}`);
      }
      report.refused = refusedRun;
      refusedRun = 0;
      return report;
    },
  };
}
