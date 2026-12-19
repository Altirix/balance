import { useSyncExternalStore } from 'react';
import type { EngineStatus, SyncEngine } from '../sync/engine';
import { createStore } from './create-store';

/** What the pill shows. "Conflict" and "Provisional" are separate UI later. */
export type SyncStatus =
  | { kind: 'synced' }
  | { kind: 'syncing' }
  | { kind: 'pending'; count: number }
  | { kind: 'offline'; count: number; storageFull: boolean }
  | { kind: 'error' };

interface SyncInputs {
  online: boolean;
  syncing: boolean;
  /** Events in the outbox that the server has not confirmed. */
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

/**
 * Raw inputs. The sync engine (a later unit) calls the setters below.
 * Screens read the derived status with `useSyncStatus()`.
 */
export const syncInputs = createStore<SyncInputs>(initialInputs());

/** Order: error, offline, syncing, pending, synced. */
function deriveStatus(i: SyncInputs): SyncStatus {
  if (i.error) return { kind: 'error' };
  if (!i.online) return { kind: 'offline', count: i.pending, storageFull: i.storageFull };
  if (i.syncing) return { kind: 'syncing' };
  if (i.pending > 0) return { kind: 'pending', count: i.pending };
  return { kind: 'synced' };
}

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

/** The sync engine registers what "Retry" does. Returns an unregister function. */
export function setRetryHandler(handler: (() => void) | undefined): void {
  retryHandler = handler;
}

/** Called when the member taps the error pill. Clears the error and asks the engine to retry. */
export function requestRetry(): void {
  setSyncError(false);
  retryHandler?.();
}

/** Follow the browser online and offline events. Returns a cleanup function. */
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

/** Reset to defaults. For tests. */
export function resetSyncStatus(): void {
  syncInputs.set(initialInputs());
}

/** The engine of the active group, or null. `sync/runtime` sets it; React reads it with `use()`. */
export const activeEngine = createStore<SyncEngine | null>(null);

/** Follows the status of whichever engine is active: a new engine is followed from then on. */
function subscribeStatus(listener: () => void): () => void {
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

const statusNow = () => activeEngine.get()?.status.get() ?? null;

/** Live status of the active group's engine, or null when sync is not running. */
export function useSyncEngineStatus(): EngineStatus | null {
  return useSyncExternalStore(subscribeStatus, statusNow, statusNow);
}
