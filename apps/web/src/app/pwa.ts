import { getDb, type BalanceDb } from '../db/store';
import { pwaState, setApplyUpdate } from '../state/pwa';
import { engineStatus, subscribeEngineStatus } from '../state/sync-status';

/** Most often a long-open app asks the server for a new version when it is shown again. */
const UPDATE_CHECK_INTERVAL_MS = 60 * 60_000;

/** `sessionStorage` key: when this tab last reloaded by itself for a newer database. */
const SELF_RELOAD_KEY = 'balance-outdated-reload';

/** A tab that reloaded by itself this recently shows the banner instead: never a reload loop. */
const SELF_RELOAD_GAP_MS = 60_000;

/** The registration of the service worker, once registered (production only). */
let registration: ServiceWorkerRegistration | null = null;
/** This tab asked the waiting worker to take over: reload when it does. */
let applying = false;

/** "Update": the waiting worker takes over (then this tab reloads), or this tab reloads. */
function applyUpdate(): void {
  const waiting = registration?.waiting ?? null;
  if (waiting === null) {
    window.location.reload();
    return;
  }
  applying = true;
  waiting.postMessage({ type: 'SKIP_WAITING' });
}

/** Shows the update banner. */
function announceUpdate(): void {
  setApplyUpdate(applyUpdate);
  pwaState.set((s) => ({ ...s, updateReady: true }));
}

/** Reloads a hidden tab now, or this tab as soon as it is hidden: nobody is typing in it. */
function reloadWhenHidden(): void {
  const last = Number(sessionStorage.getItem(SELF_RELOAD_KEY) ?? 0);
  if (Date.now() - last < SELF_RELOAD_GAP_MS) return;
  const reload = () => {
    if (document.visibilityState !== 'hidden') return;
    sessionStorage.setItem(SELF_RELOAD_KEY, String(Date.now()));
    window.location.reload();
  };
  reload();
  document.addEventListener('visibilitychange', reload);
}

/**
 * Another tab opened the database with a newer build (WD-7). This tab can no longer read or
 * write, so it offers the update banner, and reloads by itself while hidden.
 */
export function watchDatabaseVersion(db: BalanceDb = getDb()): void {
  let seen = false;
  db.onOutdated = () => {
    announceUpdate();
    if (seen) return;
    seen = true;
    reloadWhenHidden();
  };
}

/**
 * Register the service worker (production builds only).
 * Update flow: a new worker installs and waits. We tell the member and do nothing else.
 * Only when they tap "Update" do we ask the waiting worker to take over, then reload once.
 * Another tab that did that moves this tab's worker too: this tab then offers the reload.
 * A long-open app asks for a new worker when it is shown again, at most hourly (WD-8): it never
 * navigates, and the browser checks only on a navigation. An app that cannot read what the server
 * sent is most likely older than another member's: it asks at once.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;

  const sw = navigator.serviceWorker;

  sw.addEventListener('controllerchange', () => {
    // Reload at once only after the member asked for the update in this tab.
    if (applying) window.location.reload();
    else announceUpdate();
  });

  const watch = (reg: ServiceWorkerRegistration) => {
    registration = reg;
    const announceIfWaiting = () => {
      if (reg.waiting && sw.controller) announceUpdate();
    };
    announceIfWaiting();
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state !== 'installed') return;
        if (sw.controller) announceIfWaiting();
      });
    });
    let checkedAt = Date.now();
    const check = () => {
      checkedAt = Date.now();
      reg.update().catch(() => {
        // Offline: the next time the app is shown tries again.
      });
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - checkedAt < UPDATE_CHECK_INTERVAL_MS) return;
      check();
    });
    let unreadable = false;
    subscribeEngineStatus(() => {
      const before = unreadable;
      unreadable = engineStatus()?.problem === 'response';
      if (!unreadable || before) return;
      // Also when it waits already and the member chose "Later".
      announceIfWaiting();
      check();
    });
  };

  const register = () => {
    sw.register('/sw.js', { scope: '/' })
      .then(watch)
      .catch(() => {
        // Offline support is optional. The app still works online.
      });
  };
  window.addEventListener('load', register, { once: true });
}
