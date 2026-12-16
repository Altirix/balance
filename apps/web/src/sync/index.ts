/** Client sync engine: outbox push, cursor pull, triggers, notices. See engine.ts. */
export { createSyncEngine } from './engine';
export type { RunResult } from './engine';
export { activeEngine, startSync } from './runtime';
