export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface ApiConfig {
  port: number;
  databaseUrl: string;
  objectStorageEndpoint: string;
  logLevel: LogLevel;
  maxBodyBytes: number;
  version: string;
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
  };
}
