import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount } from '../src/features/account/account';
import { useAsyncEffect, useTask } from '../src/features/layout/task';
import { ScanCode } from '../src/screens/account/Codes';

const startRegistration = vi.fn(async () => ({ id: 'credential' }));

vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => true,
  startRegistration: () => startRegistration(),
  startAuthentication: async () => ({ id: 'credential' }),
}));

/** A promise and the function that settles it, for a step that ends when the test says. */
function later<T>() {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

describe('useTask', () => {
  it('fails with the problem a step returns, and with the classified error of a step that throws', async () => {
    const { result } = renderHook(() => useTask<string>(() => 'thrown'));

    await act(() => result.current.runAsync(async () => 'returned'));
    expect(result.current.problem).toBe('returned');

    await act(() =>
      result.current.runAsync(async () => {
        throw new Error('no');
      }),
    );
    expect(result.current.problem).toBe('thrown');
  });

  it('is done after a step that ends well, and busy while it runs', async () => {
    const { result } = renderHook(() => useTask<string>(() => 'thrown'));
    const step = later<undefined>();

    act(() => result.current.run(() => step.promise));
    expect(result.current.busy).toBe(true);
    await act(async () => step.settle(undefined));

    expect(result.current.state).toEqual({ kind: 'done' });
  });

  it('drops the end of an earlier run once a later one started', async () => {
    const { result } = renderHook(() => useTask<string>(() => 'thrown'));
    const first = later<string>();

    act(() => result.current.run(() => first.promise));
    act(() => result.current.run(() => new Promise<undefined>(() => undefined)));
    await act(async () => first.settle('too late'));

    expect(result.current.state).toEqual({ kind: 'busy' });
  });

  it('drops the end of a run after a reset', async () => {
    const { result } = renderHook(() => useTask<string>(() => 'thrown'));
    const step = later<string>();

    act(() => result.current.run(() => step.promise));
    act(() => result.current.reset());
    await act(async () => step.settle('too late'));

    expect(result.current.state).toEqual({ kind: 'idle' });
  });
});

describe('useAsyncEffect', () => {
  it('aborts the run of the old deps when they change, and the last one when the screen closes', () => {
    const signals: AbortSignal[] = [];
    const { rerender, unmount } = renderHook(
      ({ id }) => useAsyncEffect((signal) => void signals.push(signal), [id]),
      { initialProps: { id: 'a' } },
    );

    rerender({ id: 'b' });
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    unmount();

    expect(signals.map((s) => s.aborted)).toEqual([true, true]);
  });
});

describe('passkey options (D52)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    startRegistration.mockClear();
  });

  it('refuses options without a challenge before the browser is asked', async () => {
    const reply = { challenge_id: crypto.randomUUID(), options: { rp: { name: 'Balance' } } };
    vi.stubGlobal('fetch', async () => Response.json(reply));

    await expect(createAccount('Phone')).rejects.toThrow('Passkey options without a challenge');

    expect(startRegistration).not.toHaveBeenCalled();
  });
});

describe('code scanner camera', () => {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn<() => Promise<{ getTracks: () => (typeof track)[] }>>();

  beforeEach(() => {
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        detect() {
          return Promise.resolve([]);
        }
      },
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'mediaDevices');
    track.stop.mockClear();
    getUserMedia.mockReset();
  });

  it('stops a camera that answers after the scanner closed', async () => {
    const camera = later<{ getTracks: () => (typeof track)[] }>();
    getUserMedia.mockReturnValue(camera.promise);
    const { unmount } = render(<ScanCode onLink={() => true} onShowInstead={() => undefined} />);

    unmount();
    await act(async () => camera.settle({ getTracks: () => [track] }));

    expect(track.stop).toHaveBeenCalledTimes(1);
  });

  it('keeps one camera while the screen draws again with a new handler', async () => {
    getUserMedia.mockResolvedValue({ getTracks: () => [track] });
    const { rerender } = render(<ScanCode onLink={() => true} onShowInstead={() => undefined} />);

    rerender(<ScanCode onLink={() => false} onShowInstead={() => undefined} />);
    await act(async () => undefined);

    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(track.stop).not.toHaveBeenCalled();
  });
});
