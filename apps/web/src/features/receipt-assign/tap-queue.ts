import type { ItemAssignmentChange } from '@balance/schema';
import { ECHO_MAX_MS, TAP_WINDOW_MS } from './constants';

export interface QueueClock {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
}

class RealTimer {
  constructor(readonly id: ReturnType<typeof setTimeout>) {}
}

const realClock: QueueClock = {
  setTimeout: (fn, ms) => new RealTimer(globalThis.setTimeout(fn, ms)),
  clearTimeout: (handle) => {
    if (handle instanceof RealTimer) globalThis.clearTimeout(handle.id);
  },
  now: () => Date.now(),
};

export interface TapQueueOptions {
  /** Returns the event IDs (none when no row changed anything). */
  write: (rows: readonly ItemAssignmentChange[]) => Promise<readonly string[]>;
  /** The rows leave the screen. */
  onError?: (error: unknown) => void;
  windowMs?: number;
  echoMs?: number;
  clock?: QueueClock;
}

interface Written {
  rows: ItemAssignmentChange[];
  /** Null while the write runs. */
  eventIds: readonly string[] | null;
  doneAt: number;
}

/**
 * The taps the state does not show yet. A pause after the last tap writes the buffer; a written
 * batch stays on top until the state holds its event, so a live update never hides a tap on its
 * way. One writer at a time keeps the events in tap order.
 */
export class TapQueue {
  private buffer: ItemAssignmentChange[] = [];
  private written: Written[] = [];
  private timer: unknown = null;
  private chain: Promise<void> = Promise.resolve();
  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly windowMs: number;
  private readonly echoMs: number;
  private readonly clock: QueueClock;

  constructor(private readonly options: TapQueueOptions) {
    this.windowMs = options.windowMs ?? TAP_WINDOW_MS;
    this.echoMs = options.echoMs ?? ECHO_MAX_MS;
    this.clock = options.clock ?? realClock;
  }

  /** For `useSyncExternalStore`. */
  getVersion = (): number => this.version;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private changed(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  rows(): ItemAssignmentChange[] {
    return [...this.written.flatMap((w) => w.rows), ...this.buffer];
  }

  busy(): boolean {
    return this.buffer.length > 0 || this.written.some((w) => w.eventIds === null);
  }

  tap(rows: readonly ItemAssignmentChange[]): void {
    if (rows.length === 0) return;
    this.buffer.push(...rows);
    this.changed();
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      this.flush().catch(reportError);
    }, this.windowMs);
  }

  flush(): Promise<void> {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.buffer.length > 0) {
      const batch: Written = { rows: this.buffer, eventIds: null, doneAt: 0 };
      this.buffer = [];
      this.written.push(batch);
      this.chain = this.chain.then(() => this.run(batch));
      this.changed();
    }
    return this.chain;
  }

  /** Runs `job` after the taps so far; later taps are written after it. */
  after = (job: () => Promise<void>): Promise<void> => {
    this.flush().catch(reportError);
    const done = this.chain.then(job);
    this.chain = done.catch(() => undefined);
    return done;
  };

  private async run(batch: Written): Promise<void> {
    try {
      const ids = await this.options.write(batch.rows);
      batch.eventIds = ids;
      batch.doneAt = this.clock.now();
      if (ids.length === 0) this.written = this.written.filter((w) => w !== batch);
      else this.clock.setTimeout(() => this.prune(new Set()), this.echoMs + 1);
    } catch (error) {
      this.written = this.written.filter((w) => w !== batch);
      this.options.onError?.(error);
    }
    this.changed();
  }

  /** Drops batches the state holds now, and any after `echoMs`. */
  prune(pendingEventIds: ReadonlySet<string>): void {
    const now = this.clock.now();
    const keep = this.written.filter((w) => {
      if (w.eventIds === null) return true;
      if (w.eventIds.every((id) => pendingEventIds.has(id))) return false;
      return now - w.doneAt < this.echoMs;
    });
    if (keep.length !== this.written.length) {
      this.written = keep;
      this.changed();
    }
  }

  /** The expense is gone: forget what is not written yet. */
  discard(): void {
    if (this.timer !== null) {
      this.clock.clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.buffer.length > 0) {
      this.buffer = [];
      this.changed();
    }
  }

  dispose(): Promise<void> {
    return this.flush();
  }
}
