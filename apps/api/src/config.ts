import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface ApiConfig {
  port: number;
  databaseUrl: string;
  objectStorageEndpoint: string;
  logLevel: LogLevel;
  maxBodyBytes: number;
  version: string;
  /** Read the client IP from the proxy header. Only on behind a proxy that sets it. */
  trustProxy: boolean;
  /** Origins that may call the API from a browser on another origin. Empty by default. */
  corsAllowedOrigins: string[];
  /** Path of the limits JSON file (config/limits.json). */
  limitsFile: string;
}

export class ConfigError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) {
    super(`Invalid API configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

type Env = Record<string, string | undefined>;

function parseUrl(raw: string, protocols: string[]): boolean {
  try {
    return protocols.includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

function parseInteger(raw: string, min: number, max: number): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= min && n <= max ? n : undefined;
}

/** Reads and validates configuration. Throws ConfigError listing every problem. */
export function loadConfig(env: Env = process.env): ApiConfig {
  const issues: string[] = [];
  const get = (key: string): string | undefined => {
    const v = env[key]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };

  const portRaw = get('API_PORT');
  let port = 0;
  if (portRaw === undefined) issues.push('API_PORT is required');
  else {
    const p = parseInteger(portRaw, 1, 65535);
    if (p === undefined) issues.push('API_PORT must be an integer from 1 to 65535');
    else port = p;
  }

  const databaseUrl = get('DATABASE_URL');
  if (databaseUrl === undefined) issues.push('DATABASE_URL is required');
  else if (!parseUrl(databaseUrl, ['postgres:', 'postgresql:'])) {
    issues.push('DATABASE_URL must be a postgres:// or postgresql:// URL');
  }

  const objectStorageEndpoint = get('OBJECT_STORAGE_ENDPOINT');
  if (objectStorageEndpoint === undefined) issues.push('OBJECT_STORAGE_ENDPOINT is required');
  else if (!parseUrl(objectStorageEndpoint, ['http:', 'https:'])) {
    issues.push('OBJECT_STORAGE_ENDPOINT must be an http:// or https:// URL');
  }

  const logLevelRaw = get('LOG_LEVEL') ?? 'info';
  const logLevel = LOG_LEVELS.find((l) => l === logLevelRaw);
  if (logLevel === undefined) issues.push(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}`);

  const bodyRaw = get('API_MAX_BODY_BYTES') ?? '1048576';
  const maxBodyBytes = parseInteger(bodyRaw, 1, 1073741824);
  if (maxBodyBytes === undefined) {
    issues.push('API_MAX_BODY_BYTES must be an integer from 1 to 1073741824');
  }

  const version = get('APP_VERSION') ?? '0.0.0';

  const trustRaw = (get('TRUST_PROXY') ?? 'false').toLowerCase();
  if (trustRaw !== 'true' && trustRaw !== 'false') issues.push('TRUST_PROXY must be true or false');
  const trustProxy = trustRaw === 'true';

  const corsAllowedOrigins: string[] = [];
  for (const raw of (get('CORS_ALLOWED_ORIGINS') ?? '').split(',')) {
    const entry = raw.trim();
    if (entry === '') continue;
    const origin = parseOrigin(entry);
    if (origin === null) issues.push('CORS_ALLOWED_ORIGINS must list http(s) origins, no wildcard');
    else corsAllowedOrigins.push(origin);
  }

  const limitsFile = get('LIMITS_FILE') ?? 'config/limits.json';

  if (issues.length > 0 || logLevel === undefined || maxBodyBytes === undefined) {
    throw new ConfigError(issues);
  }
  return {
    port,
    databaseUrl: databaseUrl as string,
    objectStorageEndpoint: objectStorageEndpoint as string,
    logLevel,
    maxBodyBytes,
    version,
    trustProxy,
    corsAllowedOrigins,
    limitsFile,
  };
}

/** Normalizes `https://host:port` to an origin string, or null when it is not a plain origin. */
function parseOrigin(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.origin !== raw.replace(/\/$/, '')) return null;
    return url.origin;
  } catch {
    return null;
  }
}

const positiveInt = z.number().int().positive();
const Budget = z.strictObject({ max: positiveInt, windowSeconds: positiveInt });

/** Schema of config/limits.json. Keys that start with an underscore are comments. */
const LimitsSchema = z.strictObject({
  rate: z.strictObject({
    maxTrackedKeys: positiveInt,
    groupCreate: Budget,
    authFailure: Budget,
    pushPerGroup: Budget,
    pushPerIp: Budget,
    pullPerGroup: Budget,
    pullPerIp: Budget,
  }),
  quota: z.strictObject({
    maxEventsPerGroup: positiveInt,
    maxMembersPerGroup: positiveInt,
    maxPushBatchBytes: positiveInt,
    maxGroupStorageBytes: positiveInt,
  }),
});

/** Validated rate limits and group quota (D25). */
export type LimitsConfig = z.infer<typeof LimitsSchema>;
/** One rate budget: `max` requests for each `windowSeconds`. */
export type RateBudget = LimitsConfig['rate']['groupCreate'];

/** Defaults. They match config/limits.json, which a test keeps in step. */
export const DEFAULT_LIMITS: LimitsConfig = {
  rate: {
    maxTrackedKeys: 10_000,
    groupCreate: { max: 10, windowSeconds: 3600 },
    authFailure: { max: 20, windowSeconds: 900 },
    pushPerGroup: { max: 120, windowSeconds: 60 },
    pushPerIp: { max: 240, windowSeconds: 60 },
    pullPerGroup: { max: 600, windowSeconds: 60 },
    pullPerIp: { max: 1200, windowSeconds: 60 },
  },
  quota: {
    maxEventsPerGroup: 100_000,
    maxMembersPerGroup: 200,
    maxPushBatchBytes: 1_048_576,
    maxGroupStorageBytes: 104_857_600,
  },
};

function stripComments(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripComments);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !k.startsWith('_'))
        .map(([k, v]) => [k, stripComments(v)]),
    );
  }
  return value;
}

/** Parses the text of a limits file. Throws ConfigError listing every problem. */
export function parseLimits(text: string): LimitsConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ConfigError(['limits file is not valid JSON']);
  }
  const parsed = LimitsSchema.safeParse(stripComments(raw));
  if (!parsed.success) {
    throw new ConfigError(
      parsed.error.issues.map((i) => `limits ${i.path.join('.')}: ${i.message}`),
    );
  }
  return parsed.data;
}

/** Reads and validates the limits file at `path`. Throws ConfigError when it is missing or bad. */
export function loadLimits(path: string): LimitsConfig {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new ConfigError([`limits file cannot be read: ${path}`]);
  }
  return parseLimits(text);
}
