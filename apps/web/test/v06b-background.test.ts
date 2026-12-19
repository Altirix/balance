import { afterEach, describe, expect, it, vi } from 'vitest';
import { inBackground } from '../src/app/background';

/** inBackground (app/background.ts): work a handler cannot wait for, whose failure is not lost. */

afterEach(() => {
  vi.restoreAllMocks();
});

/** Catches what inBackground hands to queueMicrotask, instead of throwing it in the test run. */
function catchRethrow(): { thrown: () => unknown } {
  let task: (() => void) | undefined;
  vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((callback) => {
    task = callback;
  });
  return {
    thrown: () => {
      try {
        task?.();
        return undefined;
      } catch (error) {
        return error;
      }
    },
  };
}

describe('inBackground', () => {
  it('throws a failure again on its own, as an uncaught error', async () => {
    const rethrow = catchRethrow();
    const failure = new Error('write failed');

    inBackground(Promise.reject(failure));
    await Promise.resolve();
    await Promise.resolve();

    expect(rethrow.thrown()).toBe(failure);
  });

  it('throws nothing for work that succeeds', async () => {
    const rethrow = catchRethrow();

    inBackground(Promise.resolve('saved'));
    await Promise.resolve();
    await Promise.resolve();

    expect(rethrow.thrown()).toBeUndefined();
    expect(queueMicrotask).not.toHaveBeenCalled();
  });
});
