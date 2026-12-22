import { safeErrorLabel, type HeadListener, type Log } from '@balance/api/store';

/** A burst of entries (an offline phone syncing) becomes one message. */
const SETTLE_MS = 5_000;

/**
 * Runs `job` soon after a group changed, not only at the next tick. One run at a time; a change
 * during a run starts another after it. A notice lost with the connection waits for the tick.
 */
export function runOnChange(
  listener: HeadListener,
  job: () => Promise<void>,
  log: Log,
  settleMs = SETTLE_MS,
): { stop: () => Promise<void> } {
  let timer: NodeJS.Timeout | undefined;
  let running = Promise.resolve();
  const run = () => {
    timer = undefined;
    running = running
      .then(job)
      .catch((err: unknown) => log('error', `notifications failed: ${safeErrorLabel(err)}`));
  };
  listener.start({
    onNotice: () => {
      timer ??= setTimeout(run, settleMs);
    },
    onReady: () => {},
  });
  return {
    async stop() {
      await listener.stop();
      clearTimeout(timer);
      await running;
    },
  };
}
