import type { LimitsConfig } from '../config';
import {
  SCAN_RESPONSE_FORMATS,
  type ScanConfig,
  type ScanProvider,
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

/** Keys of every provider. */
const SHARED_KEYS = [
  'SCAN_TIMEOUT_SECONDS',
  'SCAN_CONCURRENCY',
  'SCAN_QUEUE_LENGTH',
  'SCAN_RESPONSE_FORMAT',
] as const;

function integer(raw: string, min: number, max: number): number | undefined {
  if (!/^\d{1,9}$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= min && n <= max ? n : undefined;
}

/** The settings that every provider shares. */
function sharedSettings(
  get: (key: string) => string | undefined,
  issues: string[],
): ScanSharedSettings | null {
  const timeoutSeconds = integer(
    get('SCAN_TIMEOUT_SECONDS') ?? String(DEFAULT_SCAN_TIMEOUT_SECONDS),
    1,
    MAX_SCAN_TIMEOUT_SECONDS,
  );
  if (timeoutSeconds === undefined) {
    issues.push(`SCAN_TIMEOUT_SECONDS must be an integer from 1 to ${MAX_SCAN_TIMEOUT_SECONDS}`);
  }
  const concurrency = integer(
    get('SCAN_CONCURRENCY') ?? String(DEFAULT_SCAN_CONCURRENCY),
    1,
    MAX_SCAN_CONCURRENCY,
  );
  if (concurrency === undefined) {
    issues.push(`SCAN_CONCURRENCY must be an integer from 1 to ${MAX_SCAN_CONCURRENCY}`);
  }
  const queueLength = integer(
    get('SCAN_QUEUE_LENGTH') ?? String(DEFAULT_SCAN_QUEUE_LENGTH),
    0,
    MAX_SCAN_QUEUE_LENGTH,
  );
  if (queueLength === undefined) {
    issues.push(`SCAN_QUEUE_LENGTH must be an integer from 0 to ${MAX_SCAN_QUEUE_LENGTH}`);
  }
  const formatRaw = get('SCAN_RESPONSE_FORMAT') ?? 'json_schema';
  const responseFormat = SCAN_RESPONSE_FORMATS.find((f) => f === formatRaw);
  if (responseFormat === undefined) {
    issues.push(`SCAN_RESPONSE_FORMAT must be one of: ${SCAN_RESPONSE_FORMATS.join(', ')}`);
  }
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

/** Keys of the other providers that are set and that the chosen provider does not use. */
function foreignKeysSet(
  get: (key: string) => string | undefined,
  provider: ScanProvider,
  registry: ScanProviderRegistry,
): string[] {
  return [...registry.values()]
    .filter((other) => other !== provider)
    .flatMap((other) => other.envKeys)
    .filter((key) => get(key) !== undefined && !provider.envKeys.includes(key));
}

/**
 * Reads the scan settings. Returns null when the scan is off. Pushes every problem into
 * `issues`. A scan key that the chosen provider does not use is a problem too: it would be ignored
 * without a word, and a security setting must not be ignored silently.
 */
export function parseScanConfig(
  get: (key: string) => string | undefined,
  issues: string[],
  registry: ScanProviderRegistry = SCAN_PROVIDER_REGISTRY,
): ScanConfig | null {
  const providerRaw = get('SCAN_PROVIDER')?.toLowerCase();
  if (providerRaw === undefined) {
    for (const key of allScanKeys(registry).filter((k) => get(k) !== undefined)) {
      issues.push(`${key} is set but SCAN_PROVIDER is not. Set it, or remove the key`);
    }
    return null;
  }
  const provider = registry.get(providerRaw);
  if (provider === undefined) {
    issues.push(`SCAN_PROVIDER must be one of: ${[...registry.keys()].join(', ')}`);
    return null;
  }
  for (const key of foreignKeysSet(get, provider, registry)) {
    issues.push(`${key} is set but SCAN_PROVIDER is ${provider.id}. Remove the key`);
  }
  const shared = sharedSettings(get, issues);
  if (shared === null) return null;
  const config = provider.configure(get, shared, issues);
  return issues.length > 0 ? null : config;
}

/** The provider of a config. */
export function scanProviderOf(
  config: Pick<ScanConfig, 'provider'>,
  registry: ScanProviderRegistry = SCAN_PROVIDER_REGISTRY,
): ScanProvider {
  const provider = registry.get(config.provider);
  if (provider === undefined) throw new Error(`No scan provider named ${config.provider}`);
  return provider;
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
