import { anthropicProvider } from './anthropic';
import type { ScanProvider } from './provider';

/*
 * The server scan providers (D20, 02 Architecture 13.2), by their `SCAN_PROVIDER` value. Adding a
 * provider: one module that exports a `ScanProvider` (see provider.ts), one line here, and its
 * keys in the config examples (docs/developer-guide.md, "Adding a receipt reader").
 */
const PROVIDERS: readonly ScanProvider[] = [anthropicProvider];

/** The providers by id. */
export const SCAN_PROVIDER_REGISTRY: ReadonlyMap<string, ScanProvider> = new Map(
  PROVIDERS.map((p) => [p.id, p]),
);

/** The values `SCAN_PROVIDER` takes. */
export const SCAN_PROVIDERS: readonly string[] = [...SCAN_PROVIDER_REGISTRY.keys()];
