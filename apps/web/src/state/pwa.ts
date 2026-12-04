import { createStore } from './create-store';

interface PwaState {
  /** A new version is installed and waiting. Applying it reloads the page. */
  updateReady: boolean;
  /** The app shell is cached. The first install finished. */
  offlineReady: boolean;
}

export const pwaState = createStore<PwaState>({ updateReady: false, offlineReady: false });

let applyUpdate: (() => void) | undefined;

export function setApplyUpdate(fn: (() => void) | undefined): void {
  applyUpdate = fn;
}

/** Called only from a button tap, so it never reloads while someone is typing. */
export function applyPendingUpdate(): void {
  applyUpdate?.();
}

export function dismissUpdate(): void {
  pwaState.set((s) => ({ ...s, updateReady: false, offlineReady: false }));
}
