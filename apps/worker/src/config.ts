import {
  ConfigError,
  LOG_LEVELS,
  ORPHAN_GRACE_SECONDS,
  parseDemoGroup,
  parseObjectStorageConfig,
  PLACEHOLDER_PASSWORD_PREFIX,
  type LogLevel,
  type ObjectStorageConfig,
} from '@balance/api/store';
import { PROVIDER_KEY_PATTERN, type RatesFallback } from './rates/frankfurter';

/** Run modes. Only `development` may use the placeholder passwords of the example env files. */
export const WORKER_ENVS = ['development', 'production'] as const;
/** Run mode type. */
export type WorkerEnv = (typeof WORKER_ENVS)[number];

/** Default seconds between two ticks (02 Architecture section 6.2: 15 minutes). */
export const DEFAULT_TICK_SECONDS = 900;
/** Shortest and longest tick interval the worker accepts. */
export const MIN_TICK_SECONDS = 10;
export const MAX_TICK_SECONDS = 86_400;

/** Default number of due bills that one query of a tick reads. */
export const DEFAULT_BATCH_SIZE = 100;
/** Largest batch size the worker accepts. */
export const MAX_BATCH_SIZE = 10_000;

/** Default and largest number of past days the rate backfill loads at start. */
export const DEFAULT_RATES_BACKFILL_DAYS = 90;
export const MAX_RATES_BACKFILL_DAYS = 365;
/** Default UTC time after which the daily rate fetch runs (ECB publishes about 16:00 CET). */
export const DEFAULT_RATES_PUBLISH_UTC = '16:30';
/** Default rate provider URL (Frankfurter API version 2, D12). Version 1 is deprecated. */
export const DEFAULT_RATES_PROVIDER_URL = 'https://api.frankfurter.dev/v2';
/** Default reference provider of the rates: the European Central Bank (key `ECB`). */
export const DEFAULT_RATES_REFERENCE_PROVIDER = 'ECB';
/** Default for currencies the reference provider does not publish: leave them out. */
export const DEFAULT_RATES_FALLBACK: RatesFallback = 'none';

/** Grace time before an attachment file without an event is an orphan: 24 hours (02 section 6b). */
export const DEFAULT_ATTACHMENT_GRACE_SECONDS = ORPHAN_GRACE_SECONDS;
/** Shortest and longest grace time. A device that was offline may push its event much later. */
export const MIN_ATTACHMENT_GRACE_SECONDS = 3600;
export const MAX_ATTACHMENT_GRACE_SECONDS = 2_592_000;
/** Default and largest number of orphan files handled by one call of the clean up. */
export const DEFAULT_ATTACHMENT_GC_BATCH = 100;
export const MAX_ATTACHMENT_GC_BATCH = 1000;
/** Default and largest number of calls in one tick, so a huge backlog is spread over ticks. */
export const DEFAULT_ATTACHMENT_GC_MAX_BATCHES = 20;
export const MAX_ATTACHMENT_GC_MAX_BATCHES = 1000;

/** Settings of the orphan attachment clean up (02 Architecture section 9). */
export interface AttachmentGcConfig {
  /** Object storage of the API. The same settings as in config/api.env. */
  objectStorage: ObjectStorageConfig;
  /** A file younger than this is never an orphan. */
  graceSeconds: number;
  /** Orphans handled by one call; the tick calls again while a call deleted a full batch. */
  batchSize: number;
  /** Most calls in one tick. */
  maxBatches: number;
}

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
  /** False: the worker never contacts the rate provider (D12). */
  ratesEnabled: boolean;
  /** Base URL of the rate provider, with its API version. */
  ratesProviderUrl: string;
  /** Key of the reference provider whose rates are stored (`RATES_REFERENCE_PROVIDER`). */
  ratesReferenceProvider: string;
  /** What to store for currencies the reference provider lacks (`RATES_FALLBACK`). */
  ratesFallback: RatesFallback;
  /** Days of rate history loaded at start. */
  ratesBackfillDays: number;
  /** UTC time of day after which the latest rates are fetched once a day. */
  ratesPublishAt: { hour: number; minute: number };
  /** Orphan attachment clean up. Null: `ATTACHMENT_GC_ENABLED=false`. */
  attachmentGc: AttachmentGcConfig | null;
  /**
   * Inactive group retention (O3). Null: `GROUP_RETENTION_ENABLED=false`. The rule itself is in
   * the `retention` section of the limits file, which can turn it off too. With both this and
   * the clean up off, the worker never opens the store.
   */
  retention: { objectStorage: ObjectStorageConfig } | null;
  /**
   * `DEMO_GROUP=on`: the worker replaces the public demo group when its reset time has passed
   * (D36). The interval is `demo.resetHours` in the limits file. Same key and values as the API.
   */
  demoGroup: boolean;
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

/** An https URL with no credentials, query, or fragment. Development also accepts http. */
function isProviderUrl(raw: string, allowHttp: boolean): boolean {
  try {
    const u = new URL(raw);
    const scheme = u.protocol === 'https:' || (allowHttp && u.protocol === 'http:');
    return scheme && u.username === '' && u.password === '' && u.search === '' && u.hash === '';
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

  const ratesEnabledRaw = (get('RATES_ENABLED') ?? 'true').toLowerCase();
  if (ratesEnabledRaw !== 'true' && ratesEnabledRaw !== 'false') {
    issues.push('RATES_ENABLED must be true or false');
  }
  const ratesEnabled = ratesEnabledRaw !== 'false';

  const ratesProviderUrl = get('RATES_PROVIDER_URL') ?? DEFAULT_RATES_PROVIDER_URL;
  if (!isProviderUrl(ratesProviderUrl, workerEnv === 'development')) {
    issues.push('RATES_PROVIDER_URL must be an https:// URL without credentials or query');
  } else if (/\/v1\/*$/.test(new URL(ratesProviderUrl).pathname)) {
    issues.push('RATES_PROVIDER_URL ends in /v1, which this worker no longer speaks: use /v2');
  }

  const ratesReferenceProvider =
    get('RATES_REFERENCE_PROVIDER') ?? DEFAULT_RATES_REFERENCE_PROVIDER;
  if (!PROVIDER_KEY_PATTERN.test(ratesReferenceProvider)) {
    issues.push('RATES_REFERENCE_PROVIDER must be a provider key such as ECB');
  }
  const ratesFallbackRaw = (get('RATES_FALLBACK') ?? DEFAULT_RATES_FALLBACK).toLowerCase();
  if (ratesFallbackRaw !== 'none' && ratesFallbackRaw !== 'blend') {
    issues.push('RATES_FALLBACK must be none or blend');
  }
  const ratesFallback: RatesFallback = ratesFallbackRaw === 'blend' ? 'blend' : 'none';

  const ratesBackfillDays = parseInteger(
    get('RATES_BACKFILL_DAYS') ?? String(DEFAULT_RATES_BACKFILL_DAYS),
    1,
    MAX_RATES_BACKFILL_DAYS,
  );
  if (ratesBackfillDays === undefined) {
    issues.push(`RATES_BACKFILL_DAYS must be an integer from 1 to ${MAX_RATES_BACKFILL_DAYS}`);
  }

  const publishMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(
    get('RATES_PUBLISH_UTC') ?? DEFAULT_RATES_PUBLISH_UTC,
  );
  if (publishMatch === null) issues.push('RATES_PUBLISH_UTC must be a time HH:MM in UTC');

  const gcRaw = (get('ATTACHMENT_GC_ENABLED') ?? 'true').toLowerCase();
  if (gcRaw !== 'true' && gcRaw !== 'false') {
    issues.push('ATTACHMENT_GC_ENABLED must be true or false');
  }
  const retentionRaw = (get('GROUP_RETENTION_ENABLED') ?? 'true').toLowerCase();
  if (retentionRaw !== 'true' && retentionRaw !== 'false') {
    issues.push('GROUP_RETENTION_ENABLED must be true or false');
  }
  // The same keys and rules as the API, including the refusal of the placeholder secret. Read
  // once, for the clean up and for the purge of deleted groups.
  let objectStorage: ObjectStorageConfig | null = null;
  if (gcRaw !== 'false' || retentionRaw !== 'false') {
    const storageIssues: string[] = [];
    objectStorage = parseObjectStorageConfig(get, workerEnv === 'development', storageIssues);
    issues.push(...storageIssues.map((i) => i.replaceAll('API_ENV', 'WORKER_ENV')));
  }
  const demoGroup = parseDemoGroup(get, issues);
  const retention = retentionRaw !== 'false' && objectStorage !== null ? { objectStorage } : null;
  let attachmentGc: AttachmentGcConfig | null = null;
  if (gcRaw !== 'false' && objectStorage !== null) {
    const graceSeconds = parseInteger(
      get('ATTACHMENT_GC_GRACE_SECONDS') ?? String(DEFAULT_ATTACHMENT_GRACE_SECONDS),
      MIN_ATTACHMENT_GRACE_SECONDS,
      MAX_ATTACHMENT_GRACE_SECONDS,
    );
    if (graceSeconds === undefined) {
      issues.push(
        `ATTACHMENT_GC_GRACE_SECONDS must be an integer from ${MIN_ATTACHMENT_GRACE_SECONDS} to ${MAX_ATTACHMENT_GRACE_SECONDS}`,
      );
    }
    const gcBatch = parseInteger(
      get('ATTACHMENT_GC_BATCH_SIZE') ?? String(DEFAULT_ATTACHMENT_GC_BATCH),
      1,
      MAX_ATTACHMENT_GC_BATCH,
    );
    if (gcBatch === undefined) {
      issues.push(
        `ATTACHMENT_GC_BATCH_SIZE must be an integer from 1 to ${MAX_ATTACHMENT_GC_BATCH}`,
      );
    }
    const gcMaxBatches = parseInteger(
      get('ATTACHMENT_GC_MAX_BATCHES') ?? String(DEFAULT_ATTACHMENT_GC_MAX_BATCHES),
      1,
      MAX_ATTACHMENT_GC_MAX_BATCHES,
    );
    if (gcMaxBatches === undefined) {
      issues.push(
        `ATTACHMENT_GC_MAX_BATCHES must be an integer from 1 to ${MAX_ATTACHMENT_GC_MAX_BATCHES}`,
      );
    }
    if (graceSeconds !== undefined && gcBatch !== undefined && gcMaxBatches !== undefined) {
      attachmentGc = { objectStorage, graceSeconds, batchSize: gcBatch, maxBatches: gcMaxBatches };
    }
  }

  if (
    issues.length > 0 ||
    logLevel === undefined ||
    tickSeconds === undefined ||
    batchSize === undefined ||
    workerEnv === undefined ||
    ratesBackfillDays === undefined ||
    publishMatch === null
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
    ratesEnabled,
    ratesProviderUrl,
    ratesReferenceProvider,
    ratesFallback,
    ratesBackfillDays,
    ratesPublishAt: { hour: Number(publishMatch[1]), minute: Number(publishMatch[2]) },
    attachmentGc,
    retention,
    demoGroup,
  };
}
