import type { LimitsConfig } from '../config';
import { readChoice, readInt, type Get } from '../env';
import {
  SCAN_RESPONSE_FORMATS,
  type ScanConfig,
  type ScanProvider,
  type ScanRuntime,
  type ScanSharedSettings,
} from './provider';
import { anthropicProvider } from './anthropic';
import { openAiCompatibleProvider } from './openai-compatible';

// The scan is OFF by default; `SCAN_PROVIDER` turns it on (D20). Addresses and keys are operator
// config only: no request can set them, so a request cannot make the API call any address (SSRF).

/** Adding a provider: one module, one entry here (developer guide, "Adding a receipt reader"). */
export const SCAN_PROVIDER_REGISTRY: ReadonlyMap<string, ScanProvider> = new Map(
  [anthropicProvider, openAiCompatibleProvider].map((p) => [p.id, p]),
);
export const SCAN_PROVIDERS: readonly string[] = [...SCAN_PROVIDER_REGISTRY.keys()];

const SHARED_KEYS = [
  'SCAN_TIMEOUT_SECONDS',
  'SCAN_CONCURRENCY',
  'SCAN_QUEUE_LENGTH',
  'SCAN_RESPONSE_FORMAT',
] as const;

function sharedSettings(get: Get, issues: string[]): ScanSharedSettings | null {
  const timeoutSeconds = readInt(get, issues, 'SCAN_TIMEOUT_SECONDS', 90, 1, 600);
  const concurrency = readInt(get, issues, 'SCAN_CONCURRENCY', 1, 1, 8);
  const queueLength = readInt(get, issues, 'SCAN_QUEUE_LENGTH', 8, 0, 100);
  const responseFormat = readChoice(
    get,
    issues,
    'SCAN_RESPONSE_FORMAT',
    SCAN_RESPONSE_FORMATS,
    'json_schema',
    false,
  );
  if (
    timeoutSeconds === undefined ||
    concurrency === undefined ||
    queueLength === undefined ||
    responseFormat === undefined
  ) {
    return null;
  }
  return { timeoutMs: timeoutSeconds * 1000, concurrency, queueLength, responseFormat };
}

/** Tests pass their own. */
export type ScanProviderRegistry = ReadonlyMap<string, ScanProvider>;

/** Null when off. A key the chosen provider does not use is a problem: never ignored silently. */
export function parseScanConfig(
  get: Get,
  issues: string[],
  registry: ScanProviderRegistry = SCAN_PROVIDER_REGISTRY,
): ScanConfig | null {
  const providerRaw = get('SCAN_PROVIDER')?.toLowerCase();
  if (providerRaw === undefined) {
    for (const key of [...SHARED_KEYS, ...[...registry.values()].flatMap((p) => p.envKeys)]) {
      if (get(key) !== undefined) {
        issues.push(`${key} is set but SCAN_PROVIDER is not. Set it, or remove the key`);
      }
    }
    return null;
  }
  const provider = registry.get(providerRaw);
  if (provider === undefined) {
    issues.push(`SCAN_PROVIDER must be one of: ${[...registry.keys()].join(', ')}`);
    return null;
  }
  for (const other of registry.values()) {
    if (other === provider) continue;
    for (const key of other.envKeys) {
      if (get(key) !== undefined && !provider.envKeys.includes(key)) {
        issues.push(`${key} is set but SCAN_PROVIDER is ${provider.id}. Remove the key`);
      }
    }
  }
  const shared = sharedSettings(get, issues);
  if (shared === null) return null;
  const config = provider.configure(get, shared, issues);
  return issues.length > 0 ? null : config;
}

export function scanProviderOf(
  config: Pick<ScanConfig, 'provider'>,
  registry: ScanProviderRegistry = SCAN_PROVIDER_REGISTRY,
): ScanProvider {
  const provider = registry.get(config.provider);
  if (provider === undefined) throw new Error(`No scan provider named ${config.provider}`);
  return provider;
}

/** The model call alone of the chosen provider, for the eval. */
export function scanRuntimeOf(config: ScanConfig): ScanRuntime {
  const runtime = scanProviderOf(config).runtime?.(config);
  if (runtime === undefined) throw new Error(`Scan provider ${config.provider} has no model call`);
  return runtime;
}

export function scanModelKey(provider: string): string | undefined {
  return SCAN_PROVIDER_REGISTRY.get(provider)?.modelKey;
}

/** Checked at start. A photo budget below `maxPhotos` would refuse a full job for ever. */
export function scanLimitIssues(
  provider: string,
  limits: LimitsConfig['scan'],
  registry: ScanProviderRegistry = SCAN_PROVIDER_REGISTRY,
): string[] {
  const issues: string[] = [];
  for (const key of ['apiImagesPerIp', 'apiImagesPerGroup'] as const) {
    if (limits[key].max < limits.maxPhotos) {
      issues.push(`scan.${key}.max must be at least scan.maxPhotos (${limits.maxPhotos})`);
    }
  }
  return [...issues, ...scanProviderOf({ provider }, registry).limitIssues(limits)];
}
