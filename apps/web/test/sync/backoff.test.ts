import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backoffDelay } from '../../src/sync/engine';
import { BACKOFF_MAX_MS, FAILURES_BEFORE_ERROR, MAX_AUTO_RETRIES } from '../../src/sync/constants';
import {
  engineFor,
  makeDevice,
  makeWorld,
  outbox,
  queue,
  settlementEvent,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

describe('backoffDelay', () => {
  it('doubles from the base, caps, and keeps jitter within half of each step', () => {
    expect(backoffDelay(1, () => 0)).toBe(500);
    expect(backoffDelay(1, () => 0.999999)).toBe(1000);
    expect(backoffDelay(2, () => 0.5)).toBe(1500);
    expect(backoffDelay(4, () => 0.5)).toBe(6000);
    expect(backoffDelay(40, () => 1)).toBe(BACKOFF_MAX_MS);
    expect(backoffDelay(40, () => 0)).toBe(BACKOFF_MAX_MS / 2);
  });
});

describe('engine retry timing (fake timers)', () => {
  let w: World;
  let a: Device;

  beforeEach(async () => {
    w = makeWorld();
    a = await makeDevice(w, w.ana, 'device-a');
    useServer(w.server);
    // IndexedDB (fake-indexeddb) uses setImmediate, which stays real.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    });
  });

  afterEach(() => {
    stopEngines();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    a.db.close();
  });

  it('retries with exponential delays, shows the error after a few failures, never gives up', async () => {
    await queue(
      a.db,
      settlementEvent(w, {
        type: 'settlement.created',
        id: newId(),
        author: w.ana,
        device: a.deviceId,
        base: 0,
        from: w.ana,
        to: w.ben,
        amount: 5,
      }),
    );
    w.server.mode = 'offline';
    const engine = engineFor(w, a);
    let attempts = 0;
    const realFetch = w.server.fetch;
    vi.stubGlobal('fetch', (...args: Parameters<typeof realFetch>) => {
      attempts += 1;
      return realFetch(...args);
    });

    expect(await engine.syncNow()).toBe('failed');
    expect(attempts).toBe(1);
    for (let failure = 1; failure < MAX_AUTO_RETRIES; failure++) {
      const delay = backoffDelay(failure, () => 0.5);
      // `vi.waitFor` moves fake time a little while it polls, so measure what is left.
      const left = (engine.status.get().nextRetryAt ?? 0) - Date.now();
      expect(left).toBeGreaterThan(delay - 100);
      expect(left).toBeLessThanOrEqual(delay);
      vi.advanceTimersByTime(left - 1);
      expect(attempts).toBe(failure);
      vi.advanceTimersByTime(1);
      await vi.waitFor(() => expect(attempts).toBe(failure + 1), { timeout: 2000, interval: 5 });
      await vi.waitFor(() => expect(engine.status.get().failures).toBe(failure + 1), {
        timeout: 2000,
        interval: 5,
      });
      expect(engine.status.get().error).toBe(failure + 1 >= FAILURES_BEFORE_ERROR);
    }
    // Past the fast retries the engine keeps trying, at most the longest delay apart (WD-6).
    const left = (engine.status.get().nextRetryAt ?? Number.POSITIVE_INFINITY) - Date.now();
    expect(left).toBeLessThanOrEqual(BACKOFF_MAX_MS);
    vi.advanceTimersByTime(left);
    await vi.waitFor(() => expect(attempts).toBe(MAX_AUTO_RETRIES + 1), {
      timeout: 2000,
      interval: 5,
    });
    expect(engine.status.get().nextRetryAt).not.toBeNull();

    // A fresh trigger (the member taps Retry) starts again and succeeds.
    w.server.mode = 'ok';
    expect(await engine.syncNow('retry')).toBe('done');
    expect(engine.status.get()).toMatchObject({ failures: 0, error: false, nextRetryAt: null });
    expect(await outbox(a.db)).toEqual([]);
  });
});
