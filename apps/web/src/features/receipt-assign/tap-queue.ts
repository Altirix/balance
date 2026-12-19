import type { ItemAssignmentChange } from '@balance/schema';
import { ECHO_MAX_MS, TAP_WINDOW_MS } from './constants';

/** Timer functions, so a test can drive time. */
export interface QueueClock {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
}

/** A timer of the real clock: the handle that `clearTimeout` takes back. */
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
  /**
   * Writes rows to the outbox as events and returns the event IDs (none when no row changed
   * anything). Throws when the rows cannot be saved.
   */
  write: (rows: readonly ItemAssignmentChange[]) => Promise<readonly string[]>;
  /** Called when `write` throws. The rows leave the screen. */
  onError?: (error: unknown) => void;
  windowMs?: number;
  echoMs?: number;
  clock?: QueueClock;
}

interface Written {
  rows: ItemAssignmentChange[];
  /** Event IDs once the write is done. Null while the write runs. */
  eventIds: readonly string[] | null;
  doneAt: number;
}

/**
 * The taps of one assign screen that the state does not show yet.
 *
 * A tap goes into a buffer and shows at once. A short pause after the last tap, the buffer is
 * written as one event with several rows (`itemsAssignedBodies` cuts it at the row limit). A
 * written batch stays on top of the state until the state holds its event, so a live update from
 * another member can never hide a tap that is still on its way. One writer runs at a time, so
 * events are queued in tap order.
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

  /** Changes each time `rows()` can differ. For `useSyncExternalStore`. */
  getVersion = (): number => this.version;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private changed(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  /** Every row that is not in the state yet, in tap order. */
  rows(): ItemAssignmentChange[] {
    return [...this.written.flatMap((w) => w.rows), ...this.buffer];
  }

  /** True while a tap waits for its write. */
  busy(): boolean {
    return this.buffer.length > 0 || this.written.some((w) => w.eventIds === null);
  }

  /** Adds the rows of one tap and starts or restarts the pause. */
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

  /** Writes the buffer now. Resolves when it is written (or failed). */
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

  /**
   * Drops written batches that the state holds now. `pendingEventIds` is the list of the state
   * (`ProjectionState.pendingEventIds`). A batch also leaves after `echoMs`, so a lost event can
   * never hide the state for long.
   */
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

  /** Forgets every tap that is not written yet (the expense is gone). Written taps stay. */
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

  /** Writes what is left. The screen calls it when it goes away. */
  dispose(): Promise<void> {
    return this.flush();
  }
}
