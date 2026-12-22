import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchNotificationTaps } from '../src/features/push';

const PATH = '/open/g1?to=%2Fexpenses%2Fe1';
const SCRIPT = readFileSync(resolve(__dirname, '../public/push-sw.js'), 'utf8');

afterEach(() => vi.unstubAllGlobals());

/** Taps a notification for `PATH` in the service worker, with these windows of the app open. */
async function tap(windows: readonly object[]) {
  const worker = Object.assign(new EventTarget(), {
    clients: { matchAll: () => Promise.resolve(windows), openWindow: vi.fn() },
  });
  // The worker script has no exports: it runs with the scope it finds as `self`.
  new Function('self', SCRIPT)(worker);
  let done: Promise<unknown> = Promise.resolve();
  const event = Object.assign(new Event('notificationclick'), {
    notification: { data: PATH, close: vi.fn() },
    waitUntil: (work: Promise<unknown>) => (done = work),
  });
  worker.dispatchEvent(event);
  await done;
  return worker.clients;
}

describe('a tap on a notification', () => {
  it('goes to its screen in the window that is open', async () => {
    const page = new EventTarget();
    vi.stubGlobal('navigator', { serviceWorker: page });
    const go = vi.fn();
    watchNotificationTaps(go);
    const focus = vi.fn(() => Promise.resolve());
    const postMessage = (data: unknown) =>
      page.dispatchEvent(new MessageEvent('message', { data }));

    const { openWindow } = await tap([{ focus, postMessage }]);

    expect(focus).toHaveBeenCalled();
    expect(go).toHaveBeenCalledExactlyOnceWith(PATH);
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('opens a window when there is none', async () => {
    const { openWindow } = await tap([]);

    expect(openWindow).toHaveBeenCalledExactlyOnceWith(PATH);
  });
});
