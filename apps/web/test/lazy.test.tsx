import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Component, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOADING_DELAY_MS, lazyScreen } from '../src/app/lazy';
import { en } from '../src/i18n/en';
import { expectHeading } from './helpers';

function Hello() {
  return <h1>Loaded screen</h1>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Renders a screen that may wait for its chunk: React retries a waiting screen only in an awaited act. */
async function show(element: ReactNode) {
  await act(async () => {
    render(element);
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('lazyScreen', () => {
  it('shows the screen once the chunk loads', async () => {
    const Screen = lazyScreen(() => Promise.resolve({ default: Hello }));
    await show(<Screen />);
    await expectHeading({ name: 'Loaded screen' });
  });

  describe('while loading', () => {
    beforeEach(() => vi.useFakeTimers());

    it('has a status region that stays empty for a fast load', async () => {
      const gate = deferred<{ default: typeof Hello }>();
      const Screen = lazyScreen(() => gate.promise);
      await show(<Screen />);
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
      await act(async () => {
        vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
      });
      expect(screen.getByRole('status')).toBeEmptyDOMElement();
      await act(async () => {
        gate.resolve({ default: Hello });
      });
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.queryByText(en.common.loading)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Loaded screen' })).toBeVisible();
    });

    it('shows the loading text after the delay', async () => {
      const gate = deferred<{ default: typeof Hello }>();
      const Screen = lazyScreen(() => gate.promise);
      await show(<Screen />);
      await act(async () => {
        vi.advanceTimersByTime(LOADING_DELAY_MS);
      });
      expect(screen.getByRole('status')).toHaveTextContent(en.common.loading);
    });
  });

  it('shows a message with a retry when the chunk fails, and loads on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let calls = 0;
    const Screen = lazyScreen(() => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
        : Promise.resolve({ default: Hello });
    });
    await show(<Screen />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.lazy.failed);
    expect(en.lazy.failed).not.toContain('—');
    const retry = screen.getByRole('button', { name: en.common.tryAgain });
    await act(() => userEvent.click(retry));
    await expectHeading({ name: 'Loaded screen' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it('keeps failing visibly when the retry fails too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Screen = lazyScreen(() => Promise.reject(new Error('offline')));
    await show(<Screen />);
    await userEvent.click(await screen.findByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.lazy.failed);
  });

  it('does not hide an error thrown while drawing the screen', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    function Broken(): never {
      throw new Error('draw failed');
    }
    const Screen = lazyScreen(() => Promise.resolve({ default: Broken }));
    const Outer = lazyScreen(() => Promise.resolve({ default: Hello }));
    await show(
      <ErrorCatcher>
        <Screen />
        <Outer />
      </ErrorCatcher>,
    );
    expect(await screen.findByText('caught: draw failed')).toBeVisible();
    expect(screen.queryByText(en.lazy.failed)).not.toBeInTheDocument();
  });
});

class ErrorCatcher extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { message: error.message };
  }
  override render() {
    return this.state.message ? <p>caught: {this.state.message}</p> : this.props.children;
  }
}

describe('preloadScreens', () => {
  it('loads every lazy screen and ignores a failed one', async () => {
    const ok = vi.fn(() => Promise.resolve({ default: Hello }));
    const bad = vi.fn(() => Promise.reject(new Error('offline')));
    // A fresh module, so screens registered by other tests in this file are not in the list.
    vi.resetModules();
    const fresh = await import('../src/app/lazy');
    fresh.lazyScreen(ok);
    fresh.lazyScreen(bad);
    performance.clearMarks(fresh.SCREENS_PRELOADED_MARK);
    await expect(fresh.preloadScreens()).resolves.toBeUndefined();
    expect(ok).toHaveBeenCalled();
    expect(bad).toHaveBeenCalled();
    expect(performance.getEntriesByName(fresh.SCREENS_PRELOADED_MARK)).toHaveLength(1);
  });

  it('asks for nothing while the browser is offline, and goes on when it is back', async () => {
    const screen = vi.fn(() => Promise.resolve({ default: Hello }));
    vi.resetModules();
    const fresh = await import('../src/app/lazy');
    fresh.lazyScreen(screen);
    performance.clearMarks(fresh.SCREENS_PRELOADED_MARK);
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const done = fresh.preloadScreens();
      await Promise.resolve();
      expect(screen).not.toHaveBeenCalled();
      expect(performance.getEntriesByName(fresh.SCREENS_PRELOADED_MARK)).toHaveLength(0);
      online.mockReturnValue(true);
      window.dispatchEvent(new Event('online'));
      await done;
      expect(screen).toHaveBeenCalledTimes(1);
      expect(performance.getEntriesByName(fresh.SCREENS_PRELOADED_MARK)).toHaveLength(1);
    } finally {
      online.mockRestore();
    }
  });
});
