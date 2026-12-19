/**
 * Lets work run on that an event handler or a timer cannot wait for. A failure is not lost: it
 * is thrown again on its own, as an uncaught error (the console, the window's `error` event),
 * as a handler that threw would be.
 */
export function inBackground(work: Promise<unknown>): void {
  work.catch((error: unknown) => {
    queueMicrotask(() => {
      throw error;
    });
  });
}
