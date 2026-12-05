import type { WorkSlots } from '../config';

/** A place in the gate. Wait for `ready`, do the work, then call `release` once. */
export interface WorkSlot {
  /** Resolves when the work may run. */
  ready: Promise<void>;
  /** Frees the place. Call once, also when the work failed or never started. */
  release(): void;
}

/** Caps slow work that runs at once (PIN review, R1). In memory, for each process. */
export interface WorkGate {
  /**
   * Takes a place: a running slot when one is free, else a place in the wait queue. Returns null
   * at once when both are full, so the caller can refuse before any work.
   */
  enter(): WorkSlot | null;
  /** Work running now. Never above `slots.running`. */
  running(): number;
  /** Requests waiting now. Never above `slots.queued`. */
  waiting(): number;
}

/**
 * Builds a gate with `slots.running` places that run and `slots.queued` places that wait, first
 * come first served. It holds no request data, only counters and callbacks.
 */
export function createWorkGate(slots: WorkSlots): WorkGate {
  let active = 0;
  const queue: (() => void)[] = [];

  function next(): void {
    const start = queue.shift();
    if (start === undefined) active -= 1;
    else start(); // the freed slot passes straight to the next waiter
  }

  return {
    enter() {
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        next();
      };
      if (active < slots.running) {
        active += 1;
        return { ready: Promise.resolve(), release };
      }
      if (queue.length >= slots.queued) return null;
      let start!: () => void;
      const ready = new Promise<void>((resolve) => {
        start = resolve;
      });
      queue.push(start);
      return {
        ready,
        release: () => {
          // A waiter that leaves before its turn gives up its place in the queue.
          const at = queue.indexOf(start);
          if (at >= 0 && !released) {
            released = true;
            queue.splice(at, 1);
            return;
          }
          release();
        },
      };
    },
    running: () => active,
    waiting: () => queue.length,
  };
}
