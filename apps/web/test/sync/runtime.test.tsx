import { render, screen } from '@testing-library/react';
import { newId } from '@balance/schema';
import { MemoryRouter } from '../../src/app/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setActiveGroupId } from '../../src/db/identity';
import { getDb } from '../../src/db/schema';
import { en } from '../../src/i18n/en';
import { getSyncStatus, requestRetry } from '../../src/state/sync-status';
import { activeEngine } from '../../src/state/sync-status';
import { startSync } from '../../src/sync/runtime';
import { SyncNotices } from '../../src/app/SyncNotices';
import { resetAll } from '../helpers';
import {
  makeDevice,
  makeWorld,
  outbox,
  queue,
  settlementEvent,
  useServer,
  type World,
} from './support';

let w: World;
let stop: () => void = () => {};

function settle(amount: number) {
  return settlementEvent(w, {
    type: 'settlement.created',
    id: newId(),
    author: w.ana,
    device: 'device-a',
    base: 0,
    from: w.ana,
    to: w.ben,
    amount,
  });
}

const wait = { timeout: 3000, interval: 10 };

beforeEach(async () => {
  await resetAll();
  w = makeWorld();
  useServer(w.server);
  await makeDevice(w, w.ana, 'device-a', getDb());
  await setActiveGroupId(w.groupId, getDb());
});

afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe('startSync (app runtime)', () => {
  it('runs on start, pushes when the outbox gains a row, and again on `online`', async () => {
    const db = getDb();
    stop = startSync(db, { lockMode: 'lease', random: () => 0.5 });
    await vi.waitFor(() => expect(w.server.requests.length).toBeGreaterThan(0), wait);
    await vi.waitFor(() => expect(activeEngine.get()?.status.get().running).toBe(false), wait);

    const first = settle(1);
    await queue(db, first);
    await vi.waitFor(() => expect(w.server.pushedIds).toContain(first.id), wait);
    // The pull empties the outbox mid-run; the run clears `syncing` only when it ends.
    await vi.waitFor(async () => {
      expect(await outbox(db)).toEqual([]);
      expect(activeEngine.get()?.status.get().running).toBe(false);
    }, wait);
    expect(getSyncStatus()).toEqual({ kind: 'synced' });

    w.server.mode = 'offline';
    const second = settle(2);
    await queue(db, second);
    await vi.waitFor(() => expect(activeEngine.get()?.status.get().failures).toBe(1), wait);
    expect(getSyncStatus()).toEqual({ kind: 'pending', count: 1 });

    w.server.mode = 'ok';
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(async () => expect(await outbox(db)).toEqual([]), wait);
    expect(w.server.log.at(-1)?.id).toBe(second.id);
  });

  it('a refused token shows "link no longer valid" and the error pill', async () => {
    w.server.token = 'BBBBBBBBBBBBBBBBBBBBBA';
    stop = startSync(getDb(), { lockMode: 'lease' });
    // The banner holds a form and a link, so it lives inside a router like in the app.
    render(
      <MemoryRouter>
        <SyncNotices />
      </MemoryRouter>,
    );
    expect(await screen.findByText(en.syncNotices.linkInvalid)).toBeVisible();
    expect(getSyncStatus()).toEqual({ kind: 'error' });
    const requests = w.server.requests.length;
    requestRetry();
    await vi.waitFor(() => expect(getSyncStatus()).toEqual({ kind: 'error' }), wait);
    expect(w.server.requests.length).toBe(requests);
  });

  it('a new token for the group restarts sync', async () => {
    const db = getDb();
    w.server.token = 'BBBBBBBBBBBBBBBBBBBBBA';
    stop = startSync(db, { lockMode: 'lease' });
    await vi.waitFor(() => expect(activeEngine.get()?.status.get().linkInvalid).toBe(true), wait);
    const queued = settle(3);
    await queue(db, queued);
    await db.groups.update(w.groupId, { token: w.server.token });
    await vi.waitFor(() => expect(w.server.pushedIds).toContain(queued.id), wait);
    expect(activeEngine.get()?.status.get().linkInvalid).toBe(false);
  });
});
