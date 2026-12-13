// Exports for the end-to-end harness (tests/e2e). They let a test run the real app on PGlite.
export { createApp } from './app';
export type { AppDeps } from './app';
export { parseLimits } from './config';
export type { LimitsConfig } from './config';
export { dbSchema, type Database } from './db/client';
export { migrateConnection, MIGRATIONS_FOLDER } from './db/migrate';
// Live update streams: the harness passes a hub with a PGlite LISTEN source.
export { HEAD_NOTIFY_CHANNEL, parseHeadNotice } from './db/head-notify';
export {
  createSourceHeadListener,
  type HeadListener,
  type HeadListenerHandlers,
  type ListenSource,
} from './sync/head-listener';
export { createStreamHub, streamSettings, type StreamHub } from './sync/stream-hub';
// Receipt scan: the harness injects a fake reader. The evaluation scripts (tests/eval) use the
// providers, the prompt, and the output reader that the API uses.
export { readerFromAnswers, ScanRuntimeError } from './scan/provider';
export type { ScanConfig, ScanImage, ScanProvider, ScanReader, ScanRuntime } from './scan/provider';
export { createAnthropicRuntime, type AnthropicScanConfig } from './scan/anthropic';
export { SCAN_PROVIDERS } from './scan/providers';
export { createScanService } from './scan/service';
// The photo cap of one scan, so the fake runtime of the harness takes as many as the schema.
export { SCAN_MAX_PHOTOS } from '@balance/schema';
export type { ScanService } from './scan/service';
export { buildDraft, parseModelOutput } from './scan/output';
export { SCAN_PROMPT_VERSION, SCAN_SYSTEM_PROMPT } from './scan/prompt';
export { parseScanConfig, scanLimitIssues, scanProviderOf } from './scan/config';
export { sniffScanImage } from './scan/image';
