import { anthropicProvider } from './anthropic';
import { openAiCompatibleProvider } from './openai-compatible';
import type { ScanProvider } from './provider';

/*
 * The server scan providers (D20, 02 Architecture 13.2), by their `SCAN_PROVIDER` value. Adding a
 * provider: one module that exports a `ScanProvider` (see provider.ts), one line here, and its
 * keys in the config examples (docs/guide/developer-guide.md, "Adding a receipt reader").
 */
const PROVIDERS: readonly ScanProvider[] = [anthropicProvider, openAiCompatibleProvider];

export const SCAN_PROVIDER_REGISTRY: ReadonlyMap<string, ScanProvider> = new Map(
  PROVIDERS.map((p) => [p.id, p]),
);

export const SCAN_PROVIDERS: readonly string[] = [...SCAN_PROVIDER_REGISTRY.keys()];
