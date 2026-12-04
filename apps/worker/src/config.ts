import {
  ConfigError,
  LOG_LEVELS,
  PLACEHOLDER_PASSWORD_PREFIX,
  type LogLevel,
} from '@balance/api/store';

/** Run modes. Only `development` may use the placeholder passwords of the example env files. */
export const WORKER_ENVS = ['development', 'production'] as const;
/** Run mode type. */
export type WorkerEnv = (typeof WORKER_ENVS)[number];

/** Default seconds between two ticks (02 Architecture section 5f: 15 minutes). */
export const DEFAULT_TICK_SECONDS = 900;
/** Shortest and longest tick interval the worker accepts. */
export const MIN_TICK_SECONDS = 10;
export const MAX_TICK_SECONDS = 86_400;

/** Default number of due bills that one query of a tick reads. */
export const DEFAULT_BATCH_SIZE = 100;
/** Largest batch size the worker accepts. */
export const MAX_BATCH_SIZE = 10_000;

/** Settings of the worker, from config/worker.env. */
export interface WorkerConfig {
  databaseUrl: string;
  logLevel: LogLevel;
  /** Seconds from the end of one tick to the start of the next. */
  tickSeconds: number;
  /** Due bills read by one query; a tick reads pages until none is left. */
  batchSize: number;
  /** Path of the limits JSON file (config/limits.json). The group quota applies to posts. */
  limitsFile: string;
  /** File touched after each completed tick, for the container health check. Null: none. */
  healthFile: string | null;
  /** `development` allows the placeholder passwords of the example env files. */
  workerEnv: WorkerEnv;
}

/** Invalid worker configuration. A `ConfigError`, so one catch handles it and the limits file. */
export class WorkerConfigError extends ConfigError {
  constructor(issues: string[]) {
    super(issues);
    this.name = 'WorkerConfigError';
    this.message = `Invalid worker configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`;
  }
}

type Env = Record<string, string | undefined>;

function parseInteger(raw: string, min: number, max: number): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= min && n <= max ? n : undefined;
}

function urlPassword(raw: string): string | null {
  try {
    const p = new URL(raw).password;
    return p === '' ? null : decodeURIComponent(p);
  } catch {
    return null;
  }
}

function isPostgresUrl(raw: string): boolean {
  try {
    return ['postgres:', 'postgresql:'].includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

/** Reads and validates the worker configuration. Throws WorkerConfigError listing every problem. */
export function loadWorkerConfig(env: Env = process.env): WorkerConfig {
  const issues: string[] = [];
  const get = (key: string): string | undefined => {
    const v = env[key]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };

  const databaseUrl = get('DATABASE_URL');
  if (databaseUrl === undefined) issues.push('DATABASE_URL is required');
  else if (!isPostgresUrl(databaseUrl)) {
    issues.push('DATABASE_URL must be a postgres:// or postgresql:// URL');
  }

  const logLevelRaw = get('LOG_LEVEL') ?? 'info';
  const logLevel = LOG_LEVELS.find((l) => l === logLevelRaw);
  if (logLevel === undefined) issues.push(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}`);

  const tickSeconds = parseInteger(
    get('WORKER_TICK_SECONDS') ?? String(DEFAULT_TICK_SECONDS),
    MIN_TICK_SECONDS,
    MAX_TICK_SECONDS,
  );
  if (tickSeconds === undefined) {
    issues.push(
      `WORKER_TICK_SECONDS must be an integer from ${MIN_TICK_SECONDS} to ${MAX_TICK_SECONDS}`,
    );
  }

  const batchSize = parseInteger(
    get('WORKER_BATCH_SIZE') ?? String(DEFAULT_BATCH_SIZE),
    1,
    MAX_BATCH_SIZE,
  );
  if (batchSize === undefined) {
    issues.push(`WORKER_BATCH_SIZE must be an integer from 1 to ${MAX_BATCH_SIZE}`);
  }

  const limitsFile = get('LIMITS_FILE') ?? 'config/limits.json';
  const healthFile = get('WORKER_HEALTH_FILE') ?? null;

  const envRaw = (get('WORKER_ENV') ?? 'production').toLowerCase();
  const workerEnv = WORKER_ENVS.find((e) => e === envRaw);
  if (workerEnv === undefined) issues.push(`WORKER_ENV must be one of: ${WORKER_ENVS.join(', ')}`);
  if (workerEnv !== 'development' && databaseUrl !== undefined) {
    const password = urlPassword(databaseUrl);
    if (password !== null && password.toLowerCase().startsWith(PLACEHOLDER_PASSWORD_PREFIX)) {
      issues.push(
        'DATABASE_URL still holds a placeholder password from the example file. Set a real one, ' +
          'or set WORKER_ENV=development for local work',
      );
    }
  }

  if (
    issues.length > 0 ||
    logLevel === undefined ||
    tickSeconds === undefined ||
    batchSize === undefined ||
    workerEnv === undefined
  ) {
    throw new WorkerConfigError(issues);
  }
  return {
    databaseUrl: databaseUrl as string,
    logLevel,
    tickSeconds,
    batchSize,
    limitsFile,
    healthFile,
    workerEnv,
  };
}
