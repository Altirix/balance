import type { LimitsConfig } from '../config';
import { readChoice, readInt, type Get } from '../env';
import {
  SCAN_RESPONSE_FORMATS,
  type ScanConfig,
  type ScanProvider,
  type ScanRuntime,
  type ScanSharedSettings,
} from './provider';
import { SCAN_PROVIDER_REGISTRY } from './providers';

/**
 * Settings of the receipt scan (D20), read from process env like the other API settings. The scan
 * is OFF by default. `SCAN_PROVIDER` turns it on and picks the provider from the registry
 * (providers.ts). Each provider reads and checks its own keys; this file reads the shared keys.
 * Addresses and keys are operator config only: no request can set or change them, so a request
 * cannot make the API call any address (no SSRF).
 */

/** Defaults of the shared keys. */
const DEFAULT_SCAN_TIMEOUT_SECONDS = 90;
const MAX_SCAN_TIMEOUT_SECONDS = 600;
const DEFAULT_SCAN_CONCURRENCY = 1;
const MAX_SCAN_CONCURRENCY = 8;
const DEFAULT_SCAN_QUEUE_LENGTH = 8;
const MAX_SCAN_QUEUE_LENGTH = 100;

const SHARED_KEYS = [
  'SCAN_TIMEOUT_SECONDS',
  'SCAN_CONCURRENCY',
  'SCAN_QUEUE_LENGTH',
  'SCAN_RESPONSE_FORMAT',
] as const;

/** The settings that every provider shares. */
function sharedSettings(get: Get, issues: string[]): ScanSharedSettings | null {
  const read = (key: string, fallback: number, min: number, max: number) =>
    readInt(get, issues, key, fallback, min, max);
  const timeoutSeconds = read(
    'SCAN_TIMEOUT_SECONDS',
    DEFAULT_SCAN_TIMEOUT_SECONDS,
    1,
    MAX_SCAN_TIMEOUT_SECONDS,
  );
  const concurrency = read('SCAN_CONCURRENCY', DEFAULT_SCAN_CONCURRENCY, 1, MAX_SCAN_CONCURRENCY);
  const queueLength = read(
    'SCAN_QUEUE_LENGTH',
    DEFAULT_SCAN_QUEUE_LENGTH,
    0,
    MAX_SCAN_QUEUE_LENGTH,
  );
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

/** The providers to choose from: `SCAN_PROVIDER_REGISTRY`. Tests pass their own. */
export type ScanProviderRegistry = ReadonlyMap<string, ScanProvider>;

/** Every key of every provider, and the shared keys. */
function allScanKeys(registry: ScanProviderRegistry): string[] {
  return [...SHARED_KEYS, ...[...registry.values()].flatMap((p) => p.envKeys)];
}

/**
 * Reads the scan settings. Returns null when the scan is off. Pushes every problem into
 * `issues`. A scan key that the chosen provider does not use is a problem too: it would be ignored
 * without a word, and a security setting must not be ignored silently.
 */
export function parseScanConfig(
  get: Get,
  issues: string[],
  registry: ScanProviderRegistry = SCAN_PROVIDER_REGISTRY,
): ScanConfig | null {
  const providerRaw = get('SCAN_PROVIDER')?.toLowerCase();
  if (providerRaw === undefined) {
    for (const key of allScanKeys(registry)) {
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

/**
 * The model call alone of the chosen provider, for the eval (tests/eval): the same prompt and
 * output reader as the API. Throws for a provider that has none.
 */
export function scanRuntimeOf(config: ScanConfig): ScanRuntime {
  const runtime = scanProviderOf(config).runtime?.(config);
  if (runtime === undefined) throw new Error(`Scan provider ${config.provider} has no model call`);
  return runtime;
}

/** The env key of the model of a provider, or undefined. */
export function scanModelKey(provider: string): string | undefined {
  return SCAN_PROVIDER_REGISTRY.get(provider)?.modelKey;
}

/**
 * Problems of the `scan` section of the limits for the chosen provider, checked at start next to
 * the env settings. A photo budget below `maxPhotos` would refuse a full job for ever. The
 * provider adds its own checks.
 */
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
