import { writeFile } from 'node:fs/promises';
import { safeErrorLabel } from '@balance/api/store';
import type { AttachmentGc } from './attachments/gc';
import type { DemoJob } from './demo/job';
import type { Log } from './log';
import type { RateJob } from './rates/job';
import type { ResetJob } from './resets/job';
import type { RetentionJob } from './retention/job';
import { runTick, type TickDeps, type TickReport } from './tick';

/** Settings of the tick loop. */
export interface WorkerOptions extends Omit<TickDeps, 'shouldStop'> {
  /** Milliseconds from the end of one tick to the start of the next. */
  intervalMs: number;
  /** The clock. The only source of "now" for the ticks. */
  now: () => Date;
  /** Called after each tick that completed, with its report: the health signal. */
  onTick?: (report: TickReport, at: Date) => void | Promise<void>;
  /**
   * Rate fetch job (D12). Runs beside the bill tick on each loop turn. It never throws and never
   * delays or fails the bill tick, and the heartbeat does not depend on it.
   */
  rates?: RateJob;
  /**
   * Orphan attachment clean up. Runs beside the bill tick like the rate job: it never
   * throws, never delays or fails the bill tick, and the heartbeat does not depend on it.
   */
  attachments?: AttachmentGc;
  /**
   * Inactive group retention (O3). Runs beside the bill tick like the clean up: it never
   * throws, never delays or fails the bill tick, and the heartbeat does not depend on it.
   */
  retention?: RetentionJob;
  /**
   * Reset of the public demo group (D36). Runs beside the bill tick like the retention job; it
   * never throws itself, and the heartbeat does not depend on it.
   */
  demo?: DemoJob;
  /** Member resets that are due (D52). Runs beside the bill tick; it never throws. */
  resets?: ResetJob;
  log: Log;
}

/** A running tick loop. */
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

/** Builds the tick loop. Ticks never overlap in one process. */
export function createWorker(options: WorkerOptions): Worker {
  const { intervalMs, log } = options;
  let stopping = false;
  let timer: NodeJS.Timeout | null = null;
  let running: Promise<TickReport | null> | null = null;

  const runRates = async (at: Date): Promise<void> => {
    if (options.rates === undefined || stopping) return;
    try {
      await options.rates.run(at);
    } catch (err) {
      log('error', `rate job failed: ${safeErrorLabel(err)}`);
    }
  };

  const runAttachments = async (at: Date): Promise<void> => {
    if (options.attachments === undefined || stopping) return;
    try {
      await options.attachments.run(at);
    } catch (err) {
      log('error', `attachment clean up failed: ${safeErrorLabel(err)}`);
    }
  };

  const runRetention = async (at: Date): Promise<void> => {
    if (options.retention === undefined || stopping) return;
    try {
      await options.retention.run(at);
    } catch (err) {
      log('error', `retention failed: ${safeErrorLabel(err)}`);
    }
  };

  const runDemo = async (at: Date): Promise<void> => {
    if (options.demo === undefined || stopping) return;
    await options.demo.run(at);
  };

  const runResets = async (at: Date): Promise<void> => {
    if (options.resets === undefined || stopping) return;
    await options.resets.run(at);
  };

  const once = async (): Promise<TickReport | null> => {
    const at = options.now();
    // Started first and awaited last: a slow or failing provider or object store cannot hold up
    // the bills.
    const ratesRun = runRates(at);
    const attachmentsRun = runAttachments(at);
    const retentionRun = runRetention(at);
    const demoRun = runDemo(at);
    const resetsRun = runResets(at);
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
      await Promise.all([ratesRun, attachmentsRun, retentionRun, demoRun, resetsRun]);
    }
  };

  const tick = (): Promise<TickReport | null> => {
    running ??= once().finally(() => {
      running = null;
    });
    return running;
  };

  const schedule = (): void => {
    if (stopping) return;
    timer = setTimeout(() => {
      timer = null;
      void tick().then(schedule);
    }, intervalMs);
  };

  return {
    start() {
      stopping = false;
      void tick().then(schedule);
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
