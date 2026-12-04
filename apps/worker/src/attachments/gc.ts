import {
  collectOrphanAttachments,
  safeErrorLabel,
  type Database,
  type ObjectStorage,
} from '@balance/api/store';
import type { Log } from '../log';

/** Settings of the orphan attachment clean up. */
export interface AttachmentGcOptions {
  db: Database;
  /**
   * Opens the object storage. Called on the first run and again after it failed, so a store that
   * is down at start (or the S3 bucket check failing) never stops the worker: the run logs a code
   * and the next tick tries again.
   */
  storage: () => Promise<ObjectStorage>;
  /** A file younger than this many seconds is never an orphan. */
  graceSeconds: number;
  /** Orphans handled by one call of `collectOrphanAttachments`. */
  batchSize: number;
  /** Most calls in one run: a large backlog is spread over ticks. */
  maxBatches: number;
  log: Log;
}

/** What one run did. Counts and a code only. */
export interface AttachmentGcReport {
  /** Calls of `collectOrphanAttachments`. */
  batches: number;
  /** Ledger rows deleted. */
  deleted: number;
  /** Rows deleted whose object could not be deleted (space is lost until the group is deleted). */
  failed: number;
  /** Why the run stopped early (a class name and a SQLSTATE, never a message), or null. */
  failure: string | null;
}

/** The clean up: call `run(now)` on each worker tick. Never throws. */
export interface AttachmentGc {
  run(now: Date): Promise<AttachmentGcReport>;
}

/**
 * Orphan attachment clean up (02 Architecture section 6b, M3-09). Each run calls
 * `collectOrphanAttachments`, and calls it again while the last call deleted a full batch, up to
 * `maxBatches` calls. Safe beside other workers and repeats: the function locks the group row for
 * each file and checks again that no event names it. A failure of the database or of opening the
 * store is logged as a code and ends the run; it never reaches the bill tick or the rate job.
 */
export function createAttachmentGc(options: AttachmentGcOptions): AttachmentGc {
  const { db, log } = options;
  let storage: ObjectStorage | null = null;
  return {
    async run(now) {
      const report: AttachmentGcReport = { batches: 0, deleted: 0, failed: 0, failure: null };
      try {
        storage ??= await options.storage();
        while (report.batches < options.maxBatches) {
          const result = await collectOrphanAttachments(db, storage, {
            graceSeconds: options.graceSeconds,
            batchSize: options.batchSize,
            now,
          });
          report.batches += 1;
          report.deleted += result.deleted;
          report.failed += result.failed;
          if (result.deleted < options.batchSize) break;
        }
      } catch (err) {
        report.failure = safeErrorLabel(err);
        log('warn', `attachment clean up failed: ${report.failure}`);
      }
      if (report.deleted > 0) log('info', `attachment clean up: ${report.deleted} files deleted`);
      if (report.failed > 0) {
        log('warn', `attachment clean up: ${report.failed} objects not deleted (STORAGE_ERROR)`);
      }
      return report;
    },
  };
}
