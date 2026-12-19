import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_TIMEOUT_MS, ApiError, apiFetch, pullEvents } from '../src/api/client';
import { NEXT_CALL_WINDOW_MS } from '../src/group/constants';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A server that accepts the request and never answers: only an abort ends the call. */
function hangingFetch() {
  const fn = vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
      }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('API call timeout (WD-3)', () => {
  it('fails a call that gets no answer as a network error once the timeout passes', async () => {
    hangingFetch();
    const call = apiFetch('/instance', { timeoutMs: 20 });
    await expect(call).rejects.toBeInstanceOf(ApiError);
    await expect(call).rejects.toMatchObject({ kind: 'network', status: 0 });
  });

  it('gives every sync call the default timeout', async () => {
    const fetchMock = hangingFetch();
    vi.useFakeTimers();
    const pull = pullEvents('g', 'token', { after: 0 });
    const outcome = pull.then(
      () => 'answered',
      (error: unknown) => error,
    );
    vi.advanceTimersByTime(API_TIMEOUT_MS - 1);
    const signal = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(signal?.aborted).toBe(false);
    vi.advanceTimersByTime(1);
    expect(signal?.aborted).toBe(true);
    expect(await outcome).toMatchObject({ kind: 'network' });
  });

  it('still lets the caller abort with its own signal, as an abort', async () => {
    hangingFetch();
    const controller = new AbortController();
    const call = apiFetch('/scan/status', { signal: controller.signal, passAbort: true });
    controller.abort();
    await expect(call).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('keeps the R8 window above the timeout it builds on', () => {
    expect(NEXT_CALL_WINDOW_MS).toBeGreaterThan(API_TIMEOUT_MS);
  });
});
