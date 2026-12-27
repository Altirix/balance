/** Work that was given up: it ran over its time, or its signal was aborted. */
export class GivenUpError extends Error {
  constructor() {
    super('given up');
    this.name = 'GivenUpError';
  }
}

/** Longest wait for the code of a reader. A stalled download ends in no error of its own. */
export const READER_LOAD_TIMEOUT_MS = 30_000;

/** The result of `work`, or a `GivenUpError` after `ms` or at an abort. The work itself goes on. */
export async function withinTime<T>(
  work: Promise<T>,
  ms: number,
  signal?: AbortSignal,
): Promise<T> {
  let stop: () => void = () => undefined;
  const over = new Promise<never>((_, reject) => {
    const giveUp = () => reject(new GivenUpError());
    const timer = setTimeout(giveUp, ms);
    signal?.addEventListener('abort', giveUp);
    stop = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', giveUp);
    };
    if (signal?.aborted === true) giveUp();
  });
  try {
    return await Promise.race([work, over]);
  } finally {
    stop();
  }
}
