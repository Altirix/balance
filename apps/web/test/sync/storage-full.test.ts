import { newId } from '@balance/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveEvent } from '../../src/features/expenses/save';
import { getSyncStatus, resetSyncStatus, setOnline } from '../../src/state/sync-status';
import { isStorageFull, StorageFullError } from '../../src/sync/storage-full';
import {
  expenseEvent,
  makeDevice,
  makeWorld,
  outbox,
  useServer,
  type Device,
  type World,
} from './support';

/*
 * A phone with full storage (17 Dec decision): online, a change goes straight to the server;
 * offline, it is not saved and the sync pill says "Offline, storage full". The device storage
 * is the edge that is faked: IndexedDB refuses the write with `QuotaExceededError`.
 */

let w: World;
let dev: Device;

beforeEach(async () => {
  w = makeWorld();
  useServer(w.server);
  dev = await makeDevice(w, w.ana, 'device-a');
  resetSyncStatus();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetSyncStatus();
});

/** IndexedDB refuses every new outbox row, as a full device does (the browser storage is the edge). */
function fillStorage(): void {
  const add = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<IDBObjectStore['add']>
  ) {
    if (this.name === 'outbox') {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    return add.apply(this, args);
  });
}

function taxi() {
  return expenseEvent(w, {
    type: 'expense.created',
    id: newId(),
    author: w.ana,
    device: 'device-a',
    base: 0,
    payer: w.ana,
    other: w.ben,
    amount: 1200,
    title: 'Taxi',
  });
}

describe('saving on a phone with full storage', () => {
  it('sends the change straight to the server when online', async () => {
    setOnline(true);
    fillStorage();
    const event = taxi();

    await saveEvent(event, dev.db);

    expect(w.server.pushedIds).toEqual([event.id]);
    expect(await outbox(dev.db)).toEqual([]);
  });

  it('refuses the change when offline, and sends nothing', async () => {
    setOnline(false);
    fillStorage();

    const saving = saveEvent(taxi(), dev.db);

    await expect(saving).rejects.toBeInstanceOf(StorageFullError);
    expect(w.server.pushedIds).toEqual([]);
  });

  it('marks the offline status as storage full', async () => {
    setOnline(false);
    fillStorage();

    await saveEvent(taxi(), dev.db).catch(() => undefined);

    expect(getSyncStatus()).toEqual({ kind: 'offline', count: 0, storageFull: true });
  });

  it('refuses the change when online but the server cannot be reached', async () => {
    setOnline(true);
    fillStorage();
    w.server.mode = 'offline';

    const saving = saveEvent(taxi(), dev.db);

    await expect(saving).rejects.toBeInstanceOf(StorageFullError);
  });

  it('clears storage full once a change fits on the device again', async () => {
    setOnline(false);
    fillStorage();
    await saveEvent(taxi(), dev.db).catch(() => undefined);
    vi.restoreAllMocks();

    await saveEvent(taxi(), dev.db);

    expect(getSyncStatus()).toEqual({ kind: 'offline', count: 1, storageFull: false });
  });

  it('refuses the change inside another transaction, even when online', async () => {
    setOnline(true);
    fillStorage();

    const saving = dev.db.transaction('rw', ['outbox'], (tx) => saveEvent(taxi(), tx));

    await expect(saving).rejects.toBeInstanceOf(StorageFullError);
    expect(w.server.pushedIds).toEqual([]);
  });

  it('passes any other storage error up unchanged', async () => {
    setOnline(true);
    vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(() => {
      throw new DOMException('The data is not valid.', 'DataError');
    });

    const saving = saveEvent(taxi(), dev.db);

    await expect(saving).rejects.not.toBeInstanceOf(StorageFullError);
    expect(w.server.pushedIds).toEqual([]);
  });
});

describe('isStorageFull', () => {
  it.each([
    ['the browser error', new DOMException('full', 'QuotaExceededError')],
    [
      'an error that wraps it as inner',
      Object.assign(new Error('abort'), { inner: new DOMException('full', 'QuotaExceededError') }),
    ],
    [
      'an error that holds it as cause',
      new Error('failed', { cause: new DOMException('full', 'QuotaExceededError') }),
    ],
  ])('knows %s', (_name, error) => {
    expect(isStorageFull(error)).toBe(true);
  });

  it.each([
    ['another browser error', new DOMException('closed', 'InvalidStateError')],
    ['a plain value', 'QuotaExceededError'],
    ['nothing', undefined],
  ])('does not count %s', (_name, error) => {
    expect(isStorageFull(error)).toBe(false);
  });
});
