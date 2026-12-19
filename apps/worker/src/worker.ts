import { writeFile } from 'node:fs/promises';
import { safeErrorLabel, type Log } from '@balance/api/store';
import { runTick, type TickDeps, type TickReport } from './tick';

export interface WorkerOptions extends Omit<TickDeps, 'shouldStop'> {
  /** Milliseconds from the end of one tick to the start of the next. */
  intervalMs: number;
  /** The clock. The only source of "now" for the ticks. */
  now: () => Date;
  /** Called after each tick that completed, with its report: the health signal. */
  onTick?: (report: TickReport, at: Date) => void | Promise<void>;
  /**
   * Jobs beside the bills (rates, attachment clean up, retention, demo reset, member resets).
   * Each starts with the tick and is awaited at its end: a slow or failing job never delays or
   * fails the bill tick, and the heartbeat does not depend on it.
   */
  jobs?: readonly SideJob[];
  log: Log;
}

/** A job beside the bills. A failure is logged as `<name> failed: <class>`; it never stops a tick. */
export interface SideJob {
  name: string;
  run(at: Date): Promise<unknown>;
}

export interface Worker {
  /** Starts the loop: a first tick at once, then one every interval. */
  start(): void;
  /** Runs one tick now, unless one is running (then waits for it). For tests and start up. */
  tick(): Promise<TickReport | null>;
  /**
   * Stops the loop. A running tick ends after the bill it is on; each bill posts in its own
   * transactions, so nothing is left half done. Resolves when no tick runs.
   */
  stop(): Promise<void>;
}

export function createWorker(options: WorkerOptions): Worker {
  const { intervalMs, log } = options;
  let stopping = false;
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<TickReport | null> | null = null;

  const runSideJob = async (job: SideJob, at: Date): Promise<void> => {
    if (stopping) return;
    try {
      await job.run(at);
    } catch (err) {
      log('error', `${job.name} failed: ${safeErrorLabel(err)}`);
    }
  };

  const once = async (): Promise<TickReport | null> => {
    const at = options.now();
    // Started first and awaited last: a slow or failing provider or object store cannot hold up
    // the bills.
    const sideRuns = (options.jobs ?? []).map((job) => runSideJob(job, at));
    try {
      const report = await runTick({ ...options, shouldStop: () => stopping }, at);
      log(
        report.failures.length > 0 ? 'warn' : 'info',
        `tick done: ${report.bills} bills, ${report.posted} posted, ${report.skipped} skipped, ` +
          `${report.busy} busy, ${report.waiting} waiting, ${report.failures.length} failed`,
      );
      if (!report.stopped) await options.onTick?.(report, at);
      return report;
    } catch (err) {
      log('error', `tick failed: ${safeErrorLabel(err)}`);
      return null;
    } finally {
      await Promise.all(sideRuns);
    }
  };

  const tick = (): Promise<TickReport | null> => {
    running ??= once().finally(() => {
      running = null;
    });
    return running;
  };

  // `once` catches every error of a tick, so the rejection handler is only a last guard.
  const tickThenSchedule = (): void => {
    tick().then(schedule, (err: unknown) => log('error', `tick failed: ${safeErrorLabel(err)}`));
  };

  const schedule = (): void => {
    if (stopping) return;
    timer = setTimeout(() => {
      timer = null;
      tickThenSchedule();
    }, intervalMs);
  };

  return {
    start() {
      stopping = false;
      tickThenSchedule();
    },
    tick,
    async stop() {
      stopping = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      await running;
    },
  };
}

/**
 * Health signal for the container health check: writes the time of the last completed tick to
 * `path`. The check reads the file age (deploy/compose.yaml). A worker that cannot reach the
 * database stops writing, so the container turns unhealthy.
 */
export function heartbeatFile(path: string): (report: TickReport, at: Date) => Promise<void> {
  return async (_report, at) => {
    await writeFile(path, `${at.toISOString()}\n`, 'utf8');
  };
}
