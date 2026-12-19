import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAM_RETRY_DEFAULT_MS } from '../../src/sync/constants';
import { backoffDelay, type SyncEngine, type SyncEngineOptions } from '../../src/sync/engine';
import { FakeStream, fakeWindow, until } from './fake-stream';
import {
  engineFor,
  expenseEvent,
  log,
  makeDevice,
  makeWorld,
  stopEngines,
  useServer,
  type Device,
  type World,
} from './support';

let w: World;
let dev: Device;
let stream: FakeStream;

beforeEach(async () => {
  w = makeWorld();
  useServer(w.server);
  dev = await makeDevice(w, w.ana, 'device-a');
  stream = new FakeStream();
});

afterEach(() => {
  stopEngines();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Fake time for the backoff waits. IndexedDB (fake-indexeddb) uses setImmediate, which stays real. */
function useFakeClock(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
}

/** Waits for `check`, moving fake time on 50 ms per step, up to 60 fake seconds. */
async function eventually(check: () => boolean): Promise<void> {
  for (let step = 0; step < 1_200; step += 1) {
    if (check()) return;
    await vi.advanceTimersByTimeAsync(50);
    // Let IndexedDB work finish; it runs on the real setImmediate.
    await new Promise((r) => setImmediate(r));
  }
  throw new Error('condition not met within 60 fake seconds');
}

const pulls = () => w.server.requests.filter((r) => r.kind === 'pull').length;
const settle = () => new Promise((r) => setTimeout(r, 60));

/** Another device stores an expense on the server, bypassing this device. */
function remoteExpense(title = 'Taxi'): void {
  const id = newId();
  w.server.pushDirect([
    expenseEvent(w, {
      type: 'expense.created',
      id,
      author: w.ben,
      device: 'device-b',
      base: 0,
      payer: w.ben,
      other: w.ana,
      amount: 1200,
      title,
    }),
  ]);
}

/** An engine with the fake stream, started, after its first run and with the stream open. */
async function live(extra: Partial<SyncEngineOptions> = {}): Promise<SyncEngine> {
  const engine = engineFor(w, dev, { stream: stream.fn, ...extra });
  engine.start();
  await until(() => engine.status.get().live);
  await engine.syncNow('manual');
  return engine;
}

describe('live update stream in the sync engine', () => {
  it('opens the stream with the token and grant from the group row', async () => {
    await live();
    expect(stream.opens).toHaveLength(1);
    expect(stream.current?.auth).toEqual({ token: w.server.token, grant: null });
  });

  it('pulls when a head notice is above the cursor, and shows the new expense', async () => {
    await live();
    remoteExpense();
    stream.current?.head(6);
    await until(async () => (await log(dev.db, w.groupId)).length === 6);
    expect(await log(dev.db, w.groupId)).toHaveLength(6);
  });

  it('a burst of notices makes one pull', async () => {
    await live();
    const before = pulls();
    remoteExpense('Taxi');
    remoteExpense('Lunch');
    remoteExpense('Train');
    stream.current?.head(6);
    stream.current?.head(7);
    stream.current?.head(8);
    stream.current?.head(8);
    await until(async () => (await log(dev.db, w.groupId)).length === 8);
    await settle();
    expect(pulls() - before).toBe(1);
  });

  it('a notice at or below the cursor makes no pull', async () => {
    await live();
    const before = pulls();
    stream.current?.head(5);
    stream.current?.head(3);
    await settle();
    expect(pulls()).toBe(before);
  });

  it('a notice that comes during a run waits for it and pulls only if still behind', async () => {
    const engine = await live();
    const before = pulls();
    remoteExpense();
    const run = engine.syncNow('manual');
    stream.current?.head(6);
    await run;
    await settle();
    // The manual run already pulled seq 6: the notice adds no pull.
    expect(pulls() - before).toBe(1);
    expect(await log(dev.db, w.groupId)).toHaveLength(6);
  });

  it('a stream that ends pulls to catch up and opens a new one', async () => {
    const engine = await live();
    const before = pulls();
    remoteExpense();
    stream.current?.end();
    await until(() => stream.opens.length === 2 && engine.status.get().live);
    expect(pulls()).toBeGreaterThan(before);
    expect(await log(dev.db, w.groupId)).toHaveLength(6);
  });

  it('a broken stream falls back to pulls', async () => {
    const engine = await live();
    const before = pulls();
    remoteExpense();

    stream.current?.break();

    await until(async () => (await log(dev.db, w.groupId)).length === 6);
    expect(engine.status.get().live).toBe(false);
    expect(pulls()).toBeGreaterThan(before);
  });

  it('waits longer before each new open while opens keep failing', async () => {
    const engine = await live({ random: () => 0 });
    useFakeClock();
    stream.script = ['offline', 'offline', 'offline', 'offline'];

    stream.current?.break();
    await eventually(() => stream.opens.length === 6 && engine.status.get().live);

    const at = stream.opens.slice(1).map((o) => o.at);
    const gaps = at.slice(1).map((t, i) => t - (at[i] ?? 0));
    const expected = [2, 3, 4, 5].map((n) =>
      Math.max(
        STREAM_RETRY_DEFAULT_MS,
        backoffDelay(n, () => 0),
      ),
    );
    expect(gaps).toEqual(expected);
  });

  it('a 429 waits for Retry-After and does not pull', async () => {
    useFakeClock();
    stream.script = [{ status: 429, code: 'rate_limited', retryAfter: 20 }];
    const engine = engineFor(w, dev, { stream: stream.fn });
    engine.start();
    await engine.syncNow('manual');
    const before = pulls();

    await vi.advanceTimersByTimeAsync(19_000);
    expect(stream.opens).toHaveLength(1);
    expect(pulls()).toBe(before);
    await eventually(() => engine.status.get().live);

    const [first, second] = stream.opens;
    expect((second?.at ?? 0) - (first?.at ?? 0)).toBe(20_000);
  });

  it('a rotated link: the stream ends, the pull gets 401, the engine shows Held and stops', async () => {
    const engine = await live({ recover: async () => false });
    w.server.token = 'BBBBBBBBBBBBBBBBBBBBBB';
    stream.script = [{ status: 401 }];
    useFakeClock();
    stream.current?.end();
    await eventually(() => engine.status.get().linkInvalid);
    // At most the one open that raced with the pull; nothing after Held.
    const opens = stream.opens.length;

    await vi.advanceTimersByTimeAsync(60_000);

    expect(engine.status.get().live).toBe(false);
    expect(stream.opens.length).toBe(opens);
  });

  it('a 401 on open makes the engine pull and show Held', async () => {
    w.server.token = 'BBBBBBBBBBBBBBBBBBBBBB';
    stream.script = [{ status: 401 }];
    const engine = engineFor(w, dev, { stream: stream.fn, recover: async () => false });
    engine.start();
    await until(() => engine.status.get().linkInvalid);
    expect(stream.opens).toHaveLength(1);
  });

  it('a 403 pin_required makes the engine pull and ask for the PIN', async () => {
    stream.script = [{ status: 403, code: 'pin_required' }];
    w.server.mode = { status: 403, code: 'pin_required' };
    const engine = engineFor(w, dev, { stream: stream.fn, recover: async () => false });
    engine.start();
    await until(() => engine.status.get().pinRequired);
    await settle();
    expect(stream.opens).toHaveLength(1);
    expect(engine.status.get().live).toBe(false);
  });

  it('closes the stream when the tab is hidden or offline and opens it again after', async () => {
    const win = fakeWindow();
    const engine = await live({ target: win.target, isOnline: win.online });
    const first = stream.current;
    win.setVisible(false);
    expect(first?.signal.aborted).toBe(true);
    expect(engine.status.get().live).toBe(false);
    await settle();
    expect(stream.opens).toHaveLength(1);
    win.setVisible(true);
    await until(() => stream.opens.length === 2 && engine.status.get().live);

    win.goOffline();
    expect(stream.current?.signal.aborted).toBe(true);
    await settle();
    expect(stream.opens).toHaveLength(2);
    win.goOnline();
    await until(() => stream.opens.length === 3 && engine.status.get().live);
  });

  it('stop() aborts the stream and opens no new one', async () => {
    const engine = await live();
    engine.stop();
    expect(stream.current?.signal.aborted).toBe(true);
    await settle();
    expect(stream.opens).toHaveLength(1);
  });

  it('a null stream option keeps the engine on timer pulls', async () => {
    const engine = engineFor(w, dev, { stream: null });
    engine.start();
    expect(await engine.syncNow('manual')).toBe('done');
    expect(engine.status.get().live).toBe(false);
  });
});
