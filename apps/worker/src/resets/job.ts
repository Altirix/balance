import {
  finishDueResets,
  safeErrorLabel,
  type Database,
  type GroupStateLoader,
} from '@balance/api/store';
import type { Log } from '../log';

/** Most member resets one run finishes. The rest wait for the next tick. */
const RESETS_PER_RUN = 50;

/** Options of `createResetJob`. */
export interface ResetJobOptions {
  db: Database;
  loader: GroupStateLoader;
  log: Log;
}

/** The member reset job (D51). */
export interface ResetJob {
  /** Finishes the resets that are due at `at`. Never throws. */
  run(at: Date): Promise<void>;
}

/**
 * Finishes due member resets (D51): unlinks each member and clears its payment details with a
 * "system" event. Runs beside the bill tick like the retention job.
 */
export function createResetJob(options: ResetJobOptions): ResetJob {
  return {
    async run(at) {
      try {
        const n = await finishDueResets(options.db, options.loader, at, RESETS_PER_RUN);
        if (n > 0) options.log('info', `member resets finished: ${n}`);
      } catch (err) {
        options.log('error', `member reset failed: ${safeErrorLabel(err)}`);
      }
    },
  };
}
