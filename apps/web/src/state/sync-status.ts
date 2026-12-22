import { useSyncExternalStore } from 'react';
import type { EngineStatus, SyncEngine } from '../sync/engine';
import { createStore } from './store';

/** What the pill shows. */
export type SyncStatus =
  | { kind: 'synced' }
  | { kind: 'syncing' }
  | { kind: 'pending'; count: number }
  | { kind: 'offline'; count: number; storageFull: boolean }
  | { kind: 'error' };

interface SyncInputs {
  online: boolean;
  syncing: boolean;
  pending: number;
  error: boolean;
  /** The last write to this device failed because its storage is full. */
  storageFull: boolean;
}

const initialInputs = (): SyncInputs => ({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  syncing: false,
  pending: 0,
  error: false,
  storageFull: false,
});

/** Set by sync; screens read the derived status with `useSyncStatus()`. */
export const syncInputs = createStore<SyncInputs>(initialInputs());

/** Order: error, offline, syncing, pending, synced. */
function deriveStatus(i: SyncInputs): SyncStatus {
  if (i.error) return { kind: 'error' };
  if (!i.online) return { kind: 'offline', count: i.pending, storageFull: i.storageFull };
  if (i.syncing) return { kind: 'syncing' };
  if (i.pending > 0) return { kind: 'pending', count: i.pending };
  return { kind: 'synced' };
}

/** @internal For tests. The app follows it with `useSyncStatus`. */
export function getSyncStatus(): SyncStatus {
  return deriveStatus(syncInputs.get());
}

export function useSyncStatus(): SyncStatus {
  return deriveStatus(syncInputs.use());
}

export const setPendingCount = (pending: number) =>
  syncInputs.set((s) => ({ ...s, pending: Math.max(0, Math.floor(pending)) }));
export const setSyncing = (syncing: boolean) => syncInputs.set((s) => ({ ...s, syncing }));
export const setSyncError = (error: boolean) => syncInputs.set((s) => ({ ...s, error }));
export const setOnline = (online: boolean) => syncInputs.set((s) => ({ ...s, online }));
export const setStorageFull = (storageFull: boolean) =>
  syncInputs.set((s) => (s.storageFull === storageFull ? s : { ...s, storageFull }));

let retryHandler: (() => void) | undefined;

/** What "Retry" on the pill does. */
export function setRetryHandler(handler: (() => void) | undefined): void {
  retryHandler = handler;
}

export function requestRetry(): void {
  setSyncError(false);
  retryHandler?.();
}

export function watchOnline(target: Window = window): () => void {
  const on = () => setOnline(true);
  const off = () => setOnline(false);
  setOnline(target.navigator.onLine);
  target.addEventListener('online', on);
  target.addEventListener('offline', off);
  return () => {
    target.removeEventListener('online', on);
    target.removeEventListener('offline', off);
  };
}

/** @internal For tests. */
export function resetSyncStatus(): void {
  syncInputs.set(initialInputs());
}

/** The engine of the active group, set by `sync/runtime`. */
export const activeEngine = createStore<SyncEngine | null>(null);

/** Calls `listener` when the engine changes, or its status. */
export function subscribeEngineStatus(listener: () => void): () => void {
  let offStatus = activeEngine.get()?.status.subscribe(listener);
  const offEngine = activeEngine.subscribe(() => {
    offStatus?.();
    offStatus = activeEngine.get()?.status.subscribe(listener);
    listener();
  });
  return () => {
    offEngine();
    offStatus?.();
  };
}

export const engineStatus = () => activeEngine.get()?.status.get() ?? null;

export function useSyncEngineStatus(): EngineStatus | null {
  return useSyncExternalStore(subscribeEngineStatus, engineStatus, engineStatus);
}
