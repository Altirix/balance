// Exports for the end-to-end harness (tests/e2e). They let a test run the real app on PGlite.
export { createApp } from './app';
export type { AppDeps } from './app';
export { parseLimits } from './config';
export type { LimitsConfig } from './config';
export { dbSchema, type Database } from './db/client';
export { MIGRATIONS_FOLDER } from './db/migrate';
// Live update streams: the harness passes a hub with a PGlite LISTEN source.
export { HEAD_NOTIFY_CHANNEL, parseHeadNotice } from './db/head-notify';
export {
  createSourceHeadListener,
  type HeadListener,
  type HeadListenerHandlers,
  type ListenSource,
} from './sync/head-listener';
export { createStreamHub, streamSettings, type StreamHub } from './sync/stream-hub';
// Receipt scan: the harness injects a fake runtime. The evaluation script (tests/eval) uses
// the adapter, the prompt, and the output reader that the API uses.
export { createOpenAiRuntime, ScanRuntimeError } from './scan/runtime';
export { createAnthropicRuntime } from './scan/anthropic';
export type { ScanImage, ScanRuntime } from './scan/runtime';
export { createScanService } from './scan/service';
// The photo cap of one scan, so the fake runtime of the harness takes as many as the schema.
export { SCAN_MAX_PHOTOS } from '@balance/schema';
export type { ScanService } from './scan/service';
export { buildDraft, parseModelOutput } from './scan/output';
export { SCAN_PROMPT_VERSION, SCAN_SYSTEM_PROMPT } from './scan/prompt';
export { parseScanConfig, scanLimitIssues } from './scan/config';
export { sniffScanImage } from './scan/image';
export type { ScanRuntimeConfig } from './scan/config';
