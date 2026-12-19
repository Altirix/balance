import { createStore } from './store';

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

export function dismissUpdate(): void {
  pwaState.set((s) => ({ ...s, updateReady: false }));
}
