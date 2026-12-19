// Exports for the end-to-end harness (tests/e2e). They let a test run the real app on PGlite.
export { createApp } from './app';

export { parseLimits } from './config';
export type { LimitsConfig } from './config';
export { dbSchema, type Database } from './db/client';
export { migrateConnection } from './db/migrate';
export { HEAD_NOTIFY_CHANNEL, parseHeadNotice } from './db/head-notify';
export { createSourceHeadListener } from './sync/head-listener';
export { createStreamHub, streamSettings } from './sync/stream-hub';
export { readerFromAnswers, ScanRuntimeError } from './scan/provider';
export type { ScanConfig, ScanImage, ScanRuntime } from './scan/provider';
export { createAnthropicRuntime, type AnthropicScanConfig } from './scan/anthropic';

export { createScanService } from './scan/service';
export { SCAN_MAX_PHOTOS } from '@balance/schema';
export type { ScanService } from './scan/service';
export { buildDraft, parseModelOutput } from './scan/output';

export { parseScanConfig, scanModelKey, scanRuntimeOf } from './scan/config';
export { sniffScanImage } from './scan/image';
