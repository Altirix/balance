import { createStore } from './store';
import { useSyncEngineStatus } from './sync-status';

/** `updateReady`: a new version waits; applying it reloads the page. */
export const pwaState = createStore({ updateReady: false });

let applyUpdate: (() => void) | undefined;

export function setApplyUpdate(fn: (() => void) | undefined): void {
  applyUpdate = fn;
}

/** Called only from a button tap, so it never reloads while someone is typing. */
export function applyPendingUpdate(): void {
  applyUpdate?.();
}

/** A new version waits, and this one cannot read what the server sends: only the update helps. */
export function useUpdateToSync(): boolean {
  const { updateReady } = pwaState.use();
  return useSyncEngineStatus()?.problem === 'response' && updateReady;
}

export function dismissUpdate(): void {
  pwaState.set((s) => ({ ...s, updateReady: false }));
}
