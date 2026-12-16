import { and, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { RETENTION_DUE_SHARE_MIN_GROUPS } from '@balance/schema';
import {
  dueForDeletion,
  finishGroupPurge,
  groups,
  inWarningPeriod,
  markGroupDeleted,
  pendingPurges,
  safeErrorLabel,
  type Database,
  type LimitsConfig,
  type ObjectStorage,
} from '@balance/api/store';
import type { Log } from '../log';

/** Settings of the retention job: the `retention` section of config/limits.json. */
export type RetentionSettings = LimitsConfig['retention'];

/** Options of `createRetentionJob`. */
export interface RetentionJobOptions {
  db: Database;
  /**
   * Opens the object storage. Called on the first run and again after it failed, like the orphan
   * clean up, so a store that is down never stops the bills.
   */
  storage: () => Promise<ObjectStorage>;
  settings: RetentionSettings;
  log: Log;
}

/**
 * Why a run did nothing (`clock_skew`), or deleted nothing new (`due_share`: too many groups due
 * at once, see `retention.maxDueSharePercent`).
 */
export type RetentionSkip = 'clock_skew' | 'due_share';

/** What one run did. Counts and codes only: no group ID, name, or date is logged. */
export interface RetentionReport {
  /** Groups that entered the warning period in this run. */
  warned: number;
  /** Inactive groups marked deleted and purged in this run. */
  deleted: number;
  /** Purges of earlier deletes (a crash, a store failure) that this run finished. */
  finished: number;
  /** Purges that failed in this run. The group stays marked and the next run tries again. */
  failed: number;
  /** Set when the run did nothing on purpose. */
  skipped: RetentionSkip | null;
  /** Why the run stopped early (a class name and a SQLSTATE), or null. */
  failure: string | null;
}

/** The job: call `run(now)` on each worker tick. Never throws. */
export interface RetentionJob {
  run(now: Date): Promise<RetentionReport>;
}

/** Reads the database clock. */
async function databaseNow(db: Database): Promise<Date> {
  const result = (await db.execute(sql`select now() as now`)) as unknown as {
    rows: { now: Date | string }[];
  };
  const value = result.rows[0]?.now;
  return value instanceof Date ? value : new Date(String(value));
}

/**
 * Inactive group retention (decision O3, M4-10). One run, in this order:
 *
 * | Step | Rule |
 * |---|---|
 * | Clock check | The database clock and the worker clock must agree within `maxClockSkewSeconds`. Else the run does nothing. |
 * | Finish purges | Marked groups whose purge did not end (a crash, a store failure) are purged first. |
 * | Clock moved back | A warning record in the future is cleared (null). The warn step records it again when the group is in the warning period. |
 * | Warn | Live groups in the warning period with no record get `retention_warned_at = now()`. |
 * | Due share | When at least `RETENTION_DUE_SHARE_MIN_GROUPS` groups and more than `maxDueSharePercent` percent of the live groups are due, the run deletes none and logs `due_share`. |
 * | Delete | Groups due for deletion (`dueForDeletion`) are marked under the row lock, with the rule checked again, then purged. |
 *
 * A group is never deleted on one reading: the deletion needs a warning record that an earlier
 * run wrote at least `warningDays` before, by the database clock. Purges per run, finished or new,
 * are capped at `maxDeletesPerTick`. All times are the database clock. Worker posts never move
 * `last_activity_at`, so a recurring bill cannot keep a forgotten group alive.
 */
export function createRetentionJob(options: RetentionJobOptions): RetentionJob {
  const { db, log, settings } = options;
  let storage: ObjectStorage | null = null;

  async function purge(groupId: string, report: RetentionReport): Promise<boolean> {
    try {
      return await finishGroupPurge(db, storage, groupId);
    } catch (err) {
      report.failed += 1;
      log('warn', `retention purge failed: ${safeErrorLabel(err)}`);
      return false;
    }
  }

  /** Marks one group deleted when it is still due under the row lock. */
  async function markIfDue(groupId: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select({ tokenHash: groups.tokenHash })
        .from(groups)
        .where(and(eq(groups.id, groupId), dueForDeletion(settings)))
        .for('update');
      if (row === undefined) return false;
      await markGroupDeleted(tx, groupId, row.tokenHash);
      return true;
    });
  }

  /**
   * True when so many groups are due at once that a clock error is more likely than real
   * inactivity (T8): at least `RETENTION_DUE_SHARE_MIN_GROUPS` due, and more than
   * `maxDueSharePercent` percent of the live groups.
   */
  async function tooManyDue(): Promise<boolean> {
    if (settings.maxDueSharePercent >= 100) return false;
    const [due] = await db
      .select({ n: count() })
      .from(groups)
      .where(and(dueForDeletion(settings), isNotNull(groups.retentionWarnedAt)));
    const dueCount = due?.n ?? 0;
    if (dueCount < RETENTION_DUE_SHARE_MIN_GROUPS) return false;
    const [live] = await db.select({ n: count() }).from(groups).where(isNull(groups.deletedAt));
    return dueCount * 100 > settings.maxDueSharePercent * (live?.n ?? 0);
  }

  return {
    async run(now) {
      const report: RetentionReport = {
        warned: 0,
        deleted: 0,
        finished: 0,
        failed: 0,
        skipped: null,
        failure: null,
      };
      try {
        const dbNow = await databaseNow(db);
        if (Math.abs(dbNow.getTime() - now.getTime()) > settings.maxClockSkewSeconds * 1000) {
          report.skipped = 'clock_skew';
          log('warn', 'retention skipped: clock_skew');
          return report;
        }
        storage ??= await options.storage();
        let budget = settings.maxDeletesPerTick;

        for (const id of await pendingPurges(db, budget)) {
          budget -= 1;
          if (await purge(id, report)) report.finished += 1;
        }

        // A record in the future comes from a clock that ran ahead. Clear it: a group that is not
        // in the warning period must not keep a record (security review M4-13, T8), and the warn
        // step below records a group that is in it again, with the right time.
        await db
          .update(groups)
          .set({ retentionWarnedAt: null })
          .where(and(isNull(groups.deletedAt), sql`${groups.retentionWarnedAt} > now()`));
        const warned = await db
          .update(groups)
          .set({ retentionWarnedAt: sql`now()` })
          .where(and(isNull(groups.retentionWarnedAt), inWarningPeriod(settings)))
          .returning({ id: groups.id });
        report.warned = warned.length;

        if (budget > 0 && (await tooManyDue())) {
          report.skipped = 'due_share';
          log('warn', 'retention deletes stopped: due_share');
        } else if (budget > 0) {
          const due = await db
            .select({ id: groups.id })
            .from(groups)
            .where(and(dueForDeletion(settings), isNotNull(groups.retentionWarnedAt)))
            .orderBy(groups.lastActivityAt)
            .limit(budget);
          for (const { id } of due) {
            if (!(await markIfDue(id))) continue;
            // Marked: the group is gone for every client. A failed purge is finished next run.
            report.deleted += 1;
            await purge(id, report);
          }
        }
      } catch (err) {
        report.failure = safeErrorLabel(err);
        log('warn', `retention failed: ${report.failure}`);
      }
      if (report.warned > 0) log('info', `retention: ${report.warned} groups warned`);
      if (report.deleted + report.finished > 0) {
        log(
          'info',
          `retention: ${report.deleted} inactive groups deleted, ${report.finished} purges finished`,
        );
      }
      return report;
    },
  };
}
