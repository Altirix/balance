export const PACKAGE = '@balance/api';

// Exports for the end-to-end harness (tests/e2e). They let a test run the real app on PGlite.
export { createApp } from './app';
export type { AppDeps } from './app';
export { parseLimits } from './config';
export type { LimitsConfig } from './config';
export { dbSchema, type Database } from './db/client';
export { MIGRATIONS_FOLDER } from './db/migrate';
