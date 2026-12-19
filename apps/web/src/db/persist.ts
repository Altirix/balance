/** The ask of this page, once made: the browser answers the same until the member changes it. */
let asked: Promise<void> | null = null;

/**
 * Asks the browser to keep this site's storage under storage pressure (build plan R6). The
 * group token and the unsent changes live only in IndexedDB, which is best-effort storage
 * until then. Asked once per page, after a group is saved and when a change waits for a push.
 * A browser without the API, or that refuses, changes nothing: the app works as before.
 */
export function askPersistentStorage(): void {
  asked ??= (async () => {
    const storage = globalThis.navigator?.storage;
    if (typeof storage?.persist !== 'function') return;
    if (await storage.persisted()) return;
    await storage.persist();
  })().catch(() => undefined);
}
