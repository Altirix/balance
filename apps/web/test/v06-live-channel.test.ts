import { afterEach, describe, expect, it } from 'vitest';
import { liveQuery, noteRead, type Subscription } from '../src/db/live';

/*
 * Messages between tabs (0.6 security review): the change channel is same-origin, but a message
 * of another shape (an older app, a stray script) must not throw in the handler or wake a query.
 */

const CHANNEL = 'balance-db-changes';

let open: { sender: BroadcastChannel; subscription: Subscription } | null = null;

afterEach(() => {
  open?.subscription.unsubscribe();
  open?.sender.close();
  open = null;
});

/** A live query that reads `meta`, and a second tab's channel. Resolves runs as they happen. */
function watchMeta() {
  let runs = 0;
  let wake: () => void = () => undefined;
  const subscription = liveQuery(async () => {
    noteRead('meta');
    runs += 1;
    wake();
    return runs;
  }).subscribe({ next: () => undefined });
  const sender = new BroadcastChannel(CHANNEL);
  open = { sender, subscription };
  const nextRun = () => new Promise<void>((resolve) => (wake = resolve));
  return { sender, runs: () => runs, nextRun };
}

const tick = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the change channel between tabs', () => {
  it('drops messages that are not a list of store names', async () => {
    const tab = watchMeta();
    await tick(10);
    const before = tab.runs();

    for (const message of [42, { length: 1, 0: 'meta' }, 'meta', [1, 'meta'], null]) {
      tab.sender.postMessage(message);
    }
    await tick(50);

    expect(tab.runs()).toBe(before);
  });

  it('runs a query again when another tab changed a store it read', async () => {
    const tab = watchMeta();
    await tick(10);
    const before = tab.runs();
    const ran = tab.nextRun();

    tab.sender.postMessage(['meta']);
    await ran;

    expect(tab.runs()).toBe(before + 1);
  });
});
