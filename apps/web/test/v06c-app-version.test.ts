import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerServiceWorker, watchDatabaseVersion } from '../src/app/pwa';
import { BalanceDb, DB_VERSION } from '../src/db/schema';
import { dismissUpdate, pwaState } from '../src/state/pwa';

let opened: BalanceDb[] = [];

afterEach(() => {
  vi.restoreAllMocks();
  opened.forEach((db) => db.close());
  opened = [];
  dismissUpdate();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** A database of this build, open. */
async function openDb(): Promise<BalanceDb> {
  const db = new BalanceDb(`app-version-${crypto.randomUUID()}`);
  opened.push(db);
  await db.open();
  return db;
}

/** Another tab opens the database with a newer build's version, then closes it. */
function newerBuildOpens(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION * 10 + 10);
    req.onsuccess = () => {
      req.result.close();
      resolve();
    };
    req.onerror = () => reject(req.error ?? new Error('open failed'));
  });
}

describe('a newer build upgrades the database in another tab (WD-7)', () => {
  it('closes this tab connection, so the upgrade is not blocked, and says it is outdated', async () => {
    const db = await openDb();
    const outdated = vi.fn();
    db.onOutdated = outdated;

    await newerBuildOpens(db.name);

    expect(outdated).toHaveBeenCalled();
    // Every later call fails, and says so again.
    outdated.mockClear();
    await expect(db.meta.get('device_id')).rejects.toMatchObject({ name: 'VersionError' });
    expect(outdated).toHaveBeenCalled();
  });

  it('shows the update banner', async () => {
    const db = await openDb();
    watchDatabaseVersion(db);

    await newerBuildOpens(db.name);

    expect(pwaState.get().updateReady).toBe(true);
  });

  it('reloads a hidden tab by itself, once in a while at most', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const db = await openDb();
    watchDatabaseVersion(db);

    await newerBuildOpens(db.name);

    expect(sessionStorage.getItem('balance-outdated-reload')).not.toBeNull();
  });
});

describe('a long-open app checks for a new version (WD-8)', () => {
  it('asks the worker registration again when shown, at most hourly', async () => {
    vi.stubEnv('PROD', true);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const update = vi.fn(() => Promise.resolve());
    const reg = Object.assign(new EventTarget(), { waiting: null, installing: null, update });
    const sw = Object.assign(new EventTarget(), {
      controller: {},
      register: vi.fn(() => Promise.resolve(reg)),
    });
    vi.stubGlobal(
      'navigator',
      Object.assign(Object.create(navigator) as Navigator, { serviceWorker: sw }),
    );
    registerServiceWorker();
    window.dispatchEvent(new Event('load'));
    await vi.waitFor(() => expect(sw.register).toHaveBeenCalled());
    await Promise.resolve();
    const shown = () => document.dispatchEvent(new Event('visibilitychange'));

    shown();
    expect(update).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 61 * 60_000);
    shown();
    expect(update).toHaveBeenCalledTimes(1);
    shown();
    expect(update).toHaveBeenCalledTimes(1);

    // Another tab tapped "Update now": the new worker controls this tab too, which runs old code.
    expect(pwaState.get().updateReady).toBe(false);
    sw.dispatchEvent(new Event('controllerchange'));
    expect(pwaState.get().updateReady).toBe(true);
  });
});
