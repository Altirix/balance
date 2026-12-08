import {
  readCurrentDemo,
  resetDemoGroup,
  safeErrorLabel,
  type DemoResetDeps,
} from '@balance/api/store';
import type { Log } from '../log';

/** Options of `createDemoJob`. */
export interface DemoJobOptions extends Omit<DemoResetDeps, 'now'> {
  log: Log;
}

/** What one run did. Counts and codes only: the demo group ID and token are never logged. */
export interface DemoJobReport {
  /** True when the run made a new demo group (the first one, or a reset). */
  created: boolean;
  /** True when the new group replaced an older one. */
  replaced: boolean;
  /** Purges of replaced demo groups that failed; the next run or the retention job ends them. */
  purgeFailures: number;
  /** Why the run failed (a class name and a SQLSTATE), or null. */
  failure: string | null;
}

/** The job: call `run(now)` on each worker tick. Never throws. */
export interface DemoJob {
  run(now: Date): Promise<DemoJobReport>;
}

/**
 * Reset of the public demo group (D36). Each run reads the pointer first, without a lock, and
 * stops when the demo group is live and not yet due: the common case costs one small query. Else
 * it calls `resetDemoGroup` with `due`, which checks again under the advisory lock, so a reset
 * by the operator tool or a second worker at the same moment makes one new group, not two. A
 * reset happens at most one tick after `next_reset_at`. The run uses the database clock for the
 * schedule; `now` only dates the sample data.
 */
export function createDemoJob(options: DemoJobOptions): DemoJob {
  const { log, ...deps } = options;
  return {
    async run(now) {
      const report: DemoJobReport = {
        created: false,
        replaced: false,
        purgeFailures: 0,
        failure: null,
      };
      try {
        const current = await readCurrentDemo(deps.db);
        if (current !== null && !current.due) return report;
        const out = await resetDemoGroup({ ...deps, now: () => now }, 'due');
        report.created = out.created;
        report.replaced = out.replaced !== null;
        report.purgeFailures = out.purgeFailures;
        if (out.created) {
          log(
            out.purgeFailures > 0 ? 'warn' : 'info',
            `demo group ${report.replaced ? 'reset' : 'created'}, ` +
              `${out.purgeFailures} purges failed`,
          );
        }
      } catch (err) {
        report.failure = safeErrorLabel(err);
        log('error', `demo reset failed: ${report.failure}`);
      }
      return report;
    },
  };
}
