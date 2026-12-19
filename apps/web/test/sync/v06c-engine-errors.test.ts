import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeStream, until } from './fake-stream';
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

let w: World;
let a: Device;

function payment() {
  return settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author: w.ana,
    device: a.deviceId,
    base: 0,
    from: w.ana,
    to: w.ben,
    amount: 100,
  });
}

beforeEach(async () => {
  w = makeWorld();
  a = await makeDevice(w, w.ana, 'device-a');
  useServer(w.server);
});

afterEach(() => {
  stopEngines();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  a.db.close();
});

describe('the engine never stops without a trace (WD-6)', () => {
  it('shows a full device at once and tries again later', async () => {
    const full = new DOMException('The quota has been exceeded', 'QuotaExceededError');
    const engine = engineFor(w, a, { pull: () => Promise.reject(full) });

    expect(await engine.syncNow()).toBe('failed');

    expect(engine.status.get()).toMatchObject({ problem: 'storage', error: true, failures: 1 });
    expect(engine.status.get().nextRetryAt).not.toBeNull();
  });

  it('counts any other error of the app as a failure with backoff', async () => {
    const engine = engineFor(w, a, { pull: () => Promise.reject(new Error('closed database')) });

    expect(await engine.syncNow()).toBe('failed');

    expect(engine.status.get()).toMatchObject({ problem: 'internal', error: false, failures: 1 });
    expect(engine.status.get().nextRetryAt).not.toBeNull();
  });

  it('sends what waits as soon as the stream is open again after the server was down', async () => {
    const stream = new FakeStream();
    const engine = engineFor(w, a, { stream: stream.fn });
    engine.start();
    await until(() => engine.status.get().live);
    // The server goes down: the stream drops, and its next open fails too.
    w.server.mode = 'offline';
    stream.script = ['offline'];
    stream.current?.break();
    // Runs keep failing, so the next automatic retry is far off.
    for (let i = 0; i < 6; i += 1) await engine.syncNow('notice');
    await queue(a.db, payment());
    await until(() => engine.status.get().failures >= 7);
    const retryAt = engine.status.get().nextRetryAt ?? 0;
    w.server.mode = 'ok';

    await until(() => engine.status.get().live, 6_000);
    await until(async () => (await outbox(a.db)).length === 0, 1_000);
    expect(Date.now()).toBeLessThan(retryAt);
  });
});
