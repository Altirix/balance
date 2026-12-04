/** Client sync engine (M1-12): outbox push, cursor pull, triggers, notices. See engine.ts. */
export { createSyncEngine } from './engine';
export type {
  EngineStatus,
  RunResult,
  SyncEngine,
  SyncEngineOptions,
  SyncProblem,
  SyncTrigger,
} from './engine';
export { activeEngine, startSync } from './runtime';
export { useSyncEngineStatus, useSyncNotices } from './hooks';
export { SyncNotices } from './SyncNotices';
export { dismissConflicts, loadSyncNotices } from './notices';
export type { ConflictItem, ConflictKind, RejectedItem, SyncNoticesData } from './notices';
export { countWaiting, discardRejected } from './outbox';
