import { readFileSync } from 'node:fs';
import {
  DEFAULT_DEMO_MAX_EVENTS_PER_GROUP,
  DEFAULT_DEMO_MAX_GROUP_STORAGE_BYTES,
  DEFAULT_DEMO_RESET_HOURS,
  DEMO_GROUP_MODES,
  GROUP_CREATION_MODES,
  MAX_DEMO_RESET_HOURS,
  MIN_DEMO_RESET_HOURS,
  type GroupCreationMode,
  DEFAULT_MAX_BATCH_BYTES,
  DEFAULT_MAX_INSTANCE_ATTACHMENT_BYTES,
  DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR,
  MAX_RATE_MAX_DAILY_MOVE_FACTOR,
  MIN_RATE_MAX_DAILY_MOVE_FACTOR,
  DEFAULT_MAX_OPEN_BATCHES_PER_GROUP,
  DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
  DEFAULT_OPEN_BATCH_MAX_AGE_DAYS,
  DEFAULT_RETENTION_MAX_DUE_SHARE_PERCENT,
  DEFAULT_RETENTION_INACTIVE_MONTHS,
  DEFAULT_RETENTION_MAX_CLOCK_SKEW_SECONDS,
  DEFAULT_RETENTION_MAX_DELETES_PER_TICK,
  DEFAULT_RETENTION_WARNING_DAYS,
  DEFAULT_SCAN_API_IMAGES_PER_GROUP_MAX,
  DEFAULT_SCAN_API_IMAGES_PER_IP_MAX,
  DEFAULT_SCAN_API_IMAGES_WINDOW_SECONDS,
  DEFAULT_SCAN_BODY_DEADLINE_SECONDS,
  DEFAULT_SCAN_BUSY_RETRY_SECONDS,
  DEFAULT_SCAN_MAX_ACTIVE_JOBS_PER_GROUP,
  DEFAULT_SCAN_MAX_ACTIVE_JOBS_PER_IP,
  DEFAULT_SCAN_JOB_TTL_SECONDS,
  DEFAULT_SCAN_MAX_IMAGE_BYTES,
  DEFAULT_SCAN_MAX_IMAGE_PIXELS,
  DEFAULT_SCAN_MAX_IMAGE_SIDE,
  DEFAULT_SCAN_MAX_IN_FLIGHT,
  DEFAULT_SCAN_MAX_IN_FLIGHT_PER_IP,
  DEFAULT_SCAN_MAX_RETAINED_JOBS,
  DEFAULT_SCAN_MAX_TOTAL_IMAGE_BYTES,
  DEFAULT_SCAN_PER_GROUP_PER_DAY,
  DEFAULT_SCAN_PER_IP_MAX,
  DEFAULT_SCAN_PER_IP_WINDOW_SECONDS,
  DEFAULT_SCAN_QUEUE_RETRY_SECONDS,
  DEFAULT_UPLOAD_BODY_DEADLINE_SECONDS,
  DEFAULT_UPLOAD_BUSY_RETRY_SECONDS,
  DEFAULT_UPLOAD_MAX_IN_FLIGHT,
  DEFAULT_UPLOAD_MAX_IN_FLIGHT_PER_IP,
  MAX_IMPORT_BATCH_EVENTS,
  MAX_RECEIPT_ASSIGNEE_ENTRIES,
  MAX_OPEN_BATCH_MAX_AGE_DAYS,
  MAX_OPEN_BATCHES_PER_GROUP,
  MAX_PUSH_EVENTS,
  MAX_UPLOAD_BODY_DEADLINE_SECONDS,
  MAX_RETENTION_MAX_CLOCK_SKEW_SECONDS,
  MAX_RETENTION_MAX_DELETES_PER_TICK,
  MAX_RETENTION_WARNING_DAYS,
  MAX_SCAN_ACTIVE_JOBS,
  MAX_SCAN_IMAGE_BYTES,
  MAX_SCAN_IMAGE_PIXELS,
  MAX_SCAN_IMAGE_SIDE,
  MAX_SCAN_JOB_TTL_SECONDS,
  MAX_SCAN_PER_GROUP_PER_DAY,
  MAX_SCAN_RETAINED_JOBS,
  MAX_SCAN_RETRY_SECONDS,
  MAX_SCAN_TOTAL_IMAGE_BYTES,
  SCAN_MAX_PHOTOS,
  MAX_UPLOAD_BUSY_RETRY_SECONDS,
  MIN_RETENTION_INACTIVE_MONTHS,
  MIN_RETENTION_WARNING_DAYS,
  MIN_SCAN_JOB_TTL_SECONDS,
} from '@balance/schema';
import { z } from 'zod';
import { parseScanConfig } from './scan/config';
import type { ScanConfig } from './scan/provider';
import { parseObjectStorageConfig, type ObjectStorageConfig } from './storage/config';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Run modes. Only `development` may use the placeholder passwords of the example env files. */
const APP_ENVS = ['development', 'production'] as const;
/** Run mode type. */
type AppEnv = (typeof APP_ENVS)[number];

/** Most proxy hops the API accepts. A larger value is almost surely a typing mistake. */
const MAX_TRUSTED_PROXY_HOPS = 5;

/** Default of `API_REQUEST_TIMEOUT_SECONDS` and `API_HEADERS_TIMEOUT_SECONDS`. */
const DEFAULT_REQUEST_TIMEOUT_SECONDS = 30;

/** Largest request or headers timeout in seconds. */
const MAX_REQUEST_TIMEOUT_SECONDS = 600;

/** Prefix of every placeholder password in config/*.env.example (F10). */
export const PLACEHOLDER_PASSWORD_PREFIX = 'change-me';

export interface ApiConfig {
  port: number;
  /** Who may create a group: `open` (default) or `operator` (terminal only). */
  groupCreation: GroupCreationMode;
  /** The public demo group (D36, `DEMO_GROUP=on`). Off by default. */
  demoGroup: boolean;
  databaseUrl: string;
  /** Object storage for attachment files (D19). Holds the secret key: never log it. */
  objectStorage: ObjectStorageConfig;
  logLevel: LogLevel;
  maxBodyBytes: number;
  version: string;
  /** Address the API listens on. Loopback by default; the compose topology sets 0.0.0.0. */
  host: string;
  /**
   * Number of reverse proxies in front of the API that each add the address of their peer to
   * `X-Forwarded-For`. 0 means the API is reached directly and the socket address is the client.
   * The shipped Caddyfile is one hop.
   */
  trustedProxyHops: number;
  /** Operator confirmed that clients reach a non-loopback API directly, with no proxy. */
  ackNoProxy: boolean;
  /** `development` allows the placeholder passwords of the example env files. */
  appEnv: AppEnv;
  /** Path of the limits JSON file (config/limits.json). */
  limitsFile: string;
  /**
   * Most milliseconds for the whole request, body included (Node `requestTimeout`). A slow body
   * cannot keep a request open for long after its headers passed auth.
   */
  requestTimeoutMs: number;
  /** Most milliseconds to receive the request headers (Node `headersTimeout`). */
  headersTimeoutMs: number;
  /**
   * Receipt scan (D20), or null when the scan is off. Off is the default: with no `SCAN_PROVIDER`
   * the scan routes answer 404. Holds the key of the provider: never log it.
   */
  scan: ScanConfig | null;
  /**
   * Passkey accounts (D52), from `PASSKEY_ORIGIN`. Null when it is not set: the account routes
   * answer 404 and `GET /v1/instance` says `accounts: false`.
   */
  passkey: PasskeyConfig | null;
}

/** Where passkeys belong (D52). A passkey only works on the site it was made for. */
export interface PasskeyConfig {
  /** Origin the browser reports: scheme and host, no path. */
  origin: string;
  /** Relying party ID: the host name of the origin. */
  rpId: string;
}

/**
 * Reads `PASSKEY_ORIGIN` (D52): the public origin of the site, scheme and host with no path. An
 * `https` origin, or `http` for a loopback host in local work. Unset: accounts are off.
 */
function parsePasskeyConfig(
  get: (key: string) => string | undefined,
  issues: string[],
): PasskeyConfig | null {
  const raw = get('PASSKEY_ORIGIN');
  if (raw === undefined) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    issues.push('PASSKEY_ORIGIN must be an origin: a scheme and a host, with no path');
    return null;
  }
  const secure =
    url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname));
  if (!secure || url.origin !== raw.replace(/\/$/, '') || url.hostname === '') {
    issues.push('PASSKEY_ORIGIN must be an https origin with no path (http only for localhost)');
    return null;
  }
  return { origin: url.origin, rpId: url.hostname };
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

/** True for `localhost`, `::1`, and any `127.x.x.x` address. */
function isLoopbackHost(host: string): boolean {
  const h = host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\.\d+\.\d+\.\d+$/.test(h);
}

/** Password of a postgres URL, decoded, or null when the URL has none or cannot be parsed. */
function urlPassword(raw: string): string | null {
  try {
    const p = new URL(raw).password;
    return p === '' ? null : decodeURIComponent(p);
  } catch {
    return null;
  }
}

function parseInteger(raw: string, min: number, max: number): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);
  return n >= min && n <= max ? n : undefined;
}

/** What the migration job needs: the database address and nothing else. */
export interface MigrateConfig {
  databaseUrl: string;
}

/**
 * Reads the settings of the migration job (`db/migrate.ts`): `DATABASE_URL`, and `API_ENV` for the
 * placeholder password rule. It never reads the other API settings, so the `migrate` service
 * needs no filler values and holds no object storage secret. Throws ConfigError.
 */
export function loadMigrateConfig(env: Env = process.env): MigrateConfig {
  const issues: string[] = [];
  const get = (key: string): string | undefined => {
    const v = env[key]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
  const databaseUrl = get('DATABASE_URL');
  if (databaseUrl === undefined) issues.push('DATABASE_URL is required');
  else if (!parseUrl(databaseUrl, ['postgres:', 'postgresql:'])) {
    issues.push('DATABASE_URL must be a postgres:// or postgresql:// URL');
  }
  const appEnvRaw = (get('API_ENV') ?? 'production').toLowerCase();
  const appEnv = APP_ENVS.find((e) => e === appEnvRaw);
  if (appEnv === undefined) issues.push(`API_ENV must be one of: ${APP_ENVS.join(', ')}`);
  if (appEnv !== 'development' && databaseUrl !== undefined) {
    const password = urlPassword(databaseUrl);
    if (password !== null && password.toLowerCase().startsWith(PLACEHOLDER_PASSWORD_PREFIX)) {
      issues.push(
        'DATABASE_URL still holds a placeholder password from the example file. Set a real one ' +
          '(for example: openssl rand -base64 24), or set API_ENV=development for local work',
      );
    }
  }
  if (issues.length > 0 || databaseUrl === undefined) throw new ConfigError(issues);
  return { databaseUrl };
}

/**
 * Reads the demo group switch `DEMO_GROUP` (D36): `on` or `off`, default `off`. The API, the worker,
 * and the operator tool read the same key, each from its own environment. Adds an issue for any
 * other value.
 */
export function parseDemoGroup(
  get: (key: string) => string | undefined,
  issues: string[],
): boolean {
  const raw = (get('DEMO_GROUP') ?? 'off').toLowerCase();
  if (!DEMO_GROUP_MODES.some((m) => m === raw)) {
    issues.push(`DEMO_GROUP must be one of: ${DEMO_GROUP_MODES.join(', ')}`);
  }
  return raw === 'on';
}

type Get = (key: string) => string | undefined;

function readPort(get: Get, issues: string[]): number {
  const portRaw = get('API_PORT');
  if (portRaw === undefined) {
    issues.push('API_PORT is required');
    return 0;
  }
  const p = parseInteger(portRaw, 1, 65535);
  if (p === undefined) issues.push('API_PORT must be an integer from 1 to 65535');
  return p ?? 0;
}

function readDatabaseUrl(get: Get, issues: string[]): string | undefined {
  const databaseUrl = get('DATABASE_URL');
  if (databaseUrl === undefined) issues.push('DATABASE_URL is required');
  else if (!parseUrl(databaseUrl, ['postgres:', 'postgresql:'])) {
    issues.push('DATABASE_URL must be a postgres:// or postgresql:// URL');
  }
  return databaseUrl;
}

/** Reads a key that must be one of `choices`, lowercased first when `lower` is set. */
function readChoice<T extends string>(
  get: Get,
  issues: string[],
  key: string,
  choices: readonly T[],
  fallback: string,
  lower = true,
): T | undefined {
  const raw = get(key) ?? fallback;
  const value = lower ? raw.toLowerCase() : raw;
  const found = choices.find((c) => c === value);
  if (found === undefined) issues.push(`${key} must be one of: ${choices.join(', ')}`);
  return found;
}

/** Reads the proxy hop count. TRUST_PROXY=true is the old name for one hop. */
function readProxyHops(get: Get, issues: string[]): number {
  // Proxy trust is a count of hops, not a switch: the client address is the entry at that
  // position from the right of X-Forwarded-For.
  const trustRaw = get('TRUST_PROXY')?.toLowerCase();
  if (trustRaw !== undefined && trustRaw !== 'true' && trustRaw !== 'false') {
    issues.push('TRUST_PROXY must be true or false');
  }
  const hopsRaw = get('TRUSTED_PROXY_HOPS');
  const legacy = trustRaw === 'true' ? 1 : 0;
  if (hopsRaw === undefined) return legacy;
  const n = parseInteger(hopsRaw, 0, MAX_TRUSTED_PROXY_HOPS);
  if (n === undefined) {
    issues.push(`TRUSTED_PROXY_HOPS must be an integer from 0 to ${MAX_TRUSTED_PROXY_HOPS}`);
    return legacy;
  }
  if ((trustRaw === 'true' && n === 0) || (trustRaw === 'false' && n > 0)) {
    issues.push('TRUST_PROXY and TRUSTED_PROXY_HOPS disagree. Set only TRUSTED_PROXY_HOPS');
  }
  return n;
}

/** Reads API_ACK_NO_PROXY and refuses a public host with no proxy unless it is acknowledged. */
function readAckNoProxy(get: Get, issues: string[], host: string, hops: number): boolean {
  const ackRaw = (get('API_ACK_NO_PROXY') ?? 'false').toLowerCase();
  if (ackRaw !== 'true' && ackRaw !== 'false') {
    issues.push('API_ACK_NO_PROXY must be true or false');
  }
  const ackNoProxy = ackRaw === 'true';
  if (!isLoopbackHost(host) && hops === 0 && !ackNoProxy) {
    issues.push(
      'API_HOST is not a loopback address and TRUSTED_PROXY_HOPS is 0. Behind a proxy every ' +
        'user would share one rate limit key. Set TRUSTED_PROXY_HOPS=1 when Caddy is the only way ' +
        'in, or set API_ACK_NO_PROXY=true if clients connect to the API directly',
    );
  }
  return ackNoProxy;
}

/** Outside development, refuses the placeholder passwords of the example file. */
function checkPlaceholderSecrets(get: Get, issues: string[], databaseUrl: string | undefined) {
  const secrets = [
    ['DATABASE_URL', databaseUrl === undefined ? null : urlPassword(databaseUrl)],
    ['POSTGRES_PASSWORD', get('POSTGRES_PASSWORD') ?? null],
    ['MINIO_ROOT_PASSWORD', get('MINIO_ROOT_PASSWORD') ?? null],
  ] as const;
  for (const [name, value] of secrets) {
    if (value !== null && value.toLowerCase().startsWith(PLACEHOLDER_PASSWORD_PREFIX)) {
      issues.push(
        `${name} still holds a placeholder password from the example file. Set a real one ` +
          '(for example: openssl rand -base64 24), or set API_ENV=development for local work',
      );
    }
  }
}

/** Request timeouts (PIN review, R2). Headers may not take longer than the whole request. */
function readTimeouts(get: Get, issues: string[]) {
  const timeout = (key: string): number | undefined => {
    const n = parseInteger(
      get(key) ?? String(DEFAULT_REQUEST_TIMEOUT_SECONDS),
      1,
      MAX_REQUEST_TIMEOUT_SECONDS,
    );
    if (n === undefined) {
      issues.push(`${key} must be an integer from 1 to ${MAX_REQUEST_TIMEOUT_SECONDS}`);
    }
    return n;
  };
  const request = timeout('API_REQUEST_TIMEOUT_SECONDS');
  const headers = timeout('API_HEADERS_TIMEOUT_SECONDS');
  if (request !== undefined && headers !== undefined && headers > request) {
    issues.push('API_HEADERS_TIMEOUT_SECONDS must not be above API_REQUEST_TIMEOUT_SECONDS');
  }
  return { request, headers };
}

/** Reads and validates configuration. Throws ConfigError listing every problem. */
export function loadConfig(env: Env = process.env): ApiConfig {
  const issues: string[] = [];
  const get = (key: string): string | undefined => {
    const v = env[key]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };

  const port = readPort(get, issues);
  const databaseUrl = readDatabaseUrl(get, issues);
  const logLevel = readChoice(get, issues, 'LOG_LEVEL', LOG_LEVELS, 'info', false);

  const maxBodyBytes = parseInteger(get('API_MAX_BODY_BYTES') ?? '1048576', 1, 1073741824);
  if (maxBodyBytes === undefined) {
    issues.push('API_MAX_BODY_BYTES must be an integer from 1 to 1073741824');
  }

  const version = get('APP_VERSION') ?? '0.0.0';

  const host = get('API_HOST') ?? '127.0.0.1';
  if (/[\s/]/.test(host)) issues.push('API_HOST must be an IP address or a host name');
  const trustedProxyHops = readProxyHops(get, issues);
  const ackNoProxy = readAckNoProxy(get, issues, host, trustedProxyHops);

  // Same-origin only (F19): there is no split-origin option. Refuse a leftover setting, so a
  // security setting is never silently ignored.
  if (get('CORS_ALLOWED_ORIGINS') !== undefined) {
    issues.push('CORS_ALLOWED_ORIGINS is not supported. The web app and the API share one origin');
  }

  const appEnv = readChoice(get, issues, 'API_ENV', APP_ENVS, 'production');
  const objectStorage = parseObjectStorageConfig(get, appEnv === 'development', issues);
  if (appEnv !== 'development') checkPlaceholderSecrets(get, issues, databaseUrl);

  const groupCreation = readChoice(get, issues, 'GROUP_CREATION', GROUP_CREATION_MODES, 'open');
  const demoGroup = parseDemoGroup(get, issues);
  const limitsFile = get('LIMITS_FILE') ?? 'config/limits.json';
  const scan = parseScanConfig(get, issues);
  const passkey = parsePasskeyConfig(get, issues);
  const timeouts = readTimeouts(get, issues);

  if (
    issues.length > 0 ||
    logLevel === undefined ||
    maxBodyBytes === undefined ||
    appEnv === undefined ||
    groupCreation === undefined ||
    timeouts.request === undefined ||
    timeouts.headers === undefined
  ) {
    throw new ConfigError(issues);
  }
  return {
    port,
    groupCreation,
    demoGroup,
    databaseUrl: databaseUrl as string,
    objectStorage,
    logLevel,
    maxBodyBytes,
    version,
    host,
    trustedProxyHops,
    ackNoProxy,
    appEnv,
    limitsFile,
    requestTimeoutMs: timeouts.request * 1000,
    headersTimeoutMs: timeouts.headers * 1000,
    scan,
    passkey,
  };
}

const positiveInt = z.number().int().positive();
const Budget = z.strictObject({ max: positiveInt, windowSeconds: positiveInt });
const Slots = z.strictObject({ running: positiveInt, queued: z.number().int().min(0) });

/**
 * Defaults of the keys added after the first limits file (F5, F6). They are optional in the file,
 * so an older file keeps working. They match config/limits.json, which a test keeps in step.
 */
const DEFAULT_GROUP_CREATE_GLOBAL = { max: 600, windowSeconds: 3600 } as const;
/**
 * Defaults of the PIN attempt budgets. Optional in the file. Only wrong PINs use them:
 * a right PIN gives its token back. They match config/limits.json, which a test keeps in step.
 */
const DEFAULT_PIN_ATTEMPT_PER_GROUP = { max: 10, windowSeconds: 900 } as const;
/** Default of `rate.pinAttemptPerIp`. */
const DEFAULT_PIN_ATTEMPT_PER_IP = { max: 20, windowSeconds: 900 } as const;
/**
 * Defaults of the PIN check budgets (PIN review, R1). Optional in the file. Every request that runs
 * scrypt uses one token, right PIN or wrong, and nothing gives it back. They bound the slow hash
 * work that one IP or one group can cause.
 */
const DEFAULT_PIN_CHECK_PER_GROUP = { max: 60, windowSeconds: 900 } as const;
/** Default of `rate.pinCheckPerIp`. */
const DEFAULT_PIN_CHECK_PER_IP = { max: 30, windowSeconds: 900 } as const;
/**
 * Default of `rate.pinHashSlots`: scrypt runs at once (32 MiB each), and requests that may wait
 * for a slot. A request over both gets 429 before any hash runs.
 */
const DEFAULT_PIN_HASH_SLOTS = { running: 2, queued: 16 } as const;
/**
 * Default of `rate.ratesPerIp`: reads of the public rate table for each client IP. A
 * client reads it about once a session, and the answer is cacheable, so the budget is small.
 */
const DEFAULT_RATES_PER_IP = { max: 60, windowSeconds: 60 } as const;
/**
 * Default of `rate.accountPerIp`: account requests with no session yet (passkey options, create,
 * sign in, recovery, add a device), for each client IP (D52). Strict: none of them is part of
 * daily use.
 */
const DEFAULT_ACCOUNT_PER_IP = { max: 30, windowSeconds: 900 } as const;
/**
 * Default of `rate.devicePollPerIp`: a new device that shows a code asks every few seconds whether
 * a signed-in device approved it (D52). A code lives 5 minutes, so one code needs about 100.
 */
const DEFAULT_DEVICE_POLL_PER_IP = { max: 240, windowSeconds: 600 } as const;
/** Default of `quota.maxPinGrantsPerGroup`: devices that hold a PIN grant in one group. */
const DEFAULT_MAX_PIN_GRANTS_PER_GROUP = 500;
/** Default of `quota.maxInstanceGroups`. */
const DEFAULT_MAX_INSTANCE_GROUPS = 100_000;
/** Default of `quota.maxInstanceStorageBytes`: 10 GiB of counted event bytes. */
const DEFAULT_MAX_INSTANCE_STORAGE_BYTES = 10_737_418_240;
/**
 * Defaults of the attachment upload budgets. Optional in the file. Uploads have their own
 * buckets, so a burst of photos cannot use the push budget and lock out sync (F3). They match
 * config/limits.json, which a test keeps in step.
 */
const DEFAULT_UPLOAD_PER_GROUP = { max: 30, windowSeconds: 60 } as const;
/** Default of `rate.uploadPerIp`. */
const DEFAULT_UPLOAD_PER_IP = { max: 60, windowSeconds: 60 } as const;
/** Default of `quota.maxAttachmentsPerGroup`: files in one group. */
const DEFAULT_MAX_ATTACHMENTS_PER_GROUP = 500;
/** Default of `quota.maxAttachmentBytesPerGroup`: 50 MiB of attachment files in one group. */
const DEFAULT_MAX_ATTACHMENT_BYTES_PER_GROUP = 52_428_800;
/**
 * Defaults of the group delete budgets. Optional in the file. A delete is rare and heavy
 * (it removes every row and file of a group), so the budgets are small and have buckets of their
 * own. A wrong confirmation name uses a token too.
 */
const DEFAULT_GROUP_DELETE_PER_GROUP = { max: 5, windowSeconds: 3600 } as const;
/** Default of `rate.groupDeletePerIp`. */
const DEFAULT_GROUP_DELETE_PER_IP = { max: 10, windowSeconds: 3600 } as const;
/**
 * Defaults of the batch commit budgets (M4 security review, T1), in work units: one staged
 * event, or `BATCH_COMMIT_UNIT_BYTES` counted bytes of staged events, whichever is more. Optional
 * in the file. Two of the largest imports fit in one hour for each group. They have buckets of
 * their own, so imports never use the push budget.
 */
const DEFAULT_BATCH_COMMIT_EVENTS_PER_GROUP = {
  max: 2 * MAX_IMPORT_BATCH_EVENTS,
  windowSeconds: 3600,
} as const;
/** Default of `rate.batchCommitEventsPerIp`. */
const DEFAULT_BATCH_COMMIT_EVENTS_PER_IP = {
  max: 4 * MAX_IMPORT_BATCH_EVENTS,
  windowSeconds: 3600,
} as const;
/**
 * A batch commit budget must hold the largest batch (`MAX_IMPORT_BATCH_EVENTS`), or a legal import
 * could never commit.
 */
const CommitBudget = Budget.refine((b) => b.max >= MAX_IMPORT_BATCH_EVENTS, {
  message: `max must be at least ${MAX_IMPORT_BATCH_EVENTS}, the largest import batch`,
});
/**
 * Defaults of the receipt work budgets (M5 security review, U1), in work units: an
 * `expense.items_assigned` costs the assignee entries of its target receipt (at least 1), taken
 * just before it applies. Optional in the file. A tap on a receipt of 20 lines shared by two
 * members costs about 40 units. Buckets of their own, never the push buckets.
 */
const DEFAULT_RECEIPT_WORK_PER_GROUP = { max: 40_000, windowSeconds: 60 } as const;
/** Default of `rate.receiptWorkPerIp`. */
const DEFAULT_RECEIPT_WORK_PER_IP = { max: 40_000, windowSeconds: 60 } as const;
/**
 * A receipt work budget must hold one event on the largest receipt
 * (`MAX_RECEIPT_ASSIGNEE_ENTRIES`), or a legal tap could never apply.
 */
const ReceiptWorkBudget = Budget.refine((b) => b.max >= MAX_RECEIPT_ASSIGNEE_ENTRIES, {
  message: `max must be at least ${MAX_RECEIPT_ASSIGNEE_ENTRIES}, the largest receipt`,
});
/** Default of `sync.maxClientClockAheadSeconds`: one day. */
const DEFAULT_MAX_CLIENT_CLOCK_AHEAD_SECONDS = 86_400;

/** Default of `stream.openPerIp`: stream opens for each client IP. */
const STREAM_OPEN = { max: 60, windowSeconds: 60 } as const;
/**
 * Defaults of the optional `stream` section (D08): caps of open event streams and their
 * intervals. They match config/limits.json, which a test keeps in step.
 */
export const DEFAULT_STREAM_LIMITS = {
  maxPerGroup: 50,
  maxPerIp: 20,
  maxPerIpPerGroup: 4,
  maxPerInstance: 2_000,
  openPerIp: STREAM_OPEN,
  heartbeatSeconds: 25,
  recheckSeconds: 30,
  pollSeconds: 2,
  retrySeconds: 3,
  busyRetrySeconds: 30,
  maxLifetimeSeconds: 3_600,
} as const;
const D = DEFAULT_STREAM_LIMITS;
/** The `stream` section. Seconds are bounded so a typing mistake cannot stop heartbeats. */
const StreamLimitsSchema = z.strictObject({
  maxPerGroup: positiveInt.default(D.maxPerGroup),
  maxPerIp: positiveInt.default(D.maxPerIp),
  maxPerIpPerGroup: positiveInt.default(D.maxPerIpPerGroup),
  maxPerInstance: positiveInt.default(D.maxPerInstance),
  openPerIp: Budget.default({ ...STREAM_OPEN }),
  heartbeatSeconds: positiveInt.max(120).default(D.heartbeatSeconds),
  recheckSeconds: positiveInt.max(600).default(D.recheckSeconds),
  pollSeconds: positiveInt.max(60).default(D.pollSeconds),
  retrySeconds: positiveInt.max(600).default(D.retrySeconds),
  busyRetrySeconds: positiveInt.max(3_600).default(D.busyRetrySeconds),
  maxLifetimeSeconds: positiveInt.max(86_400).default(D.maxLifetimeSeconds),
});

/**
 * Defaults of the optional `upload` section (M3 security review, S1): slots for attachment
 * bodies in flight and the body deadline. They match config/limits.json, which a test keeps in
 * step.
 */
const DEFAULT_UPLOAD_LIMITS = {
  maxInFlight: DEFAULT_UPLOAD_MAX_IN_FLIGHT,
  maxInFlightPerIp: DEFAULT_UPLOAD_MAX_IN_FLIGHT_PER_IP,
  bodyDeadlineSeconds: DEFAULT_UPLOAD_BODY_DEADLINE_SECONDS,
  busyRetrySeconds: DEFAULT_UPLOAD_BUSY_RETRY_SECONDS,
} as const;
const U = DEFAULT_UPLOAD_LIMITS;
/** The `upload` section. */
const UploadLimitsSchema = z.strictObject({
  maxInFlight: positiveInt.default(U.maxInFlight),
  maxInFlightPerIp: positiveInt.default(U.maxInFlightPerIp),
  bodyDeadlineSeconds: positiveInt
    .max(MAX_UPLOAD_BODY_DEADLINE_SECONDS)
    .default(U.bodyDeadlineSeconds),
  busyRetrySeconds: positiveInt.max(MAX_UPLOAD_BUSY_RETRY_SECONDS).default(U.busyRetrySeconds),
});

/**
 * Defaults of the optional `retention` section (decision O3): the inactive group rule of
 * the worker and the warning date of the API. They match config/limits.json, which a test keeps
 * in step.
 */
const DEFAULT_RETENTION_LIMITS = {
  enabled: true,
  inactiveMonths: DEFAULT_RETENTION_INACTIVE_MONTHS,
  warningDays: DEFAULT_RETENTION_WARNING_DAYS,
  maxDeletesPerTick: DEFAULT_RETENTION_MAX_DELETES_PER_TICK,
  maxClockSkewSeconds: DEFAULT_RETENTION_MAX_CLOCK_SKEW_SECONDS,
  maxDueSharePercent: DEFAULT_RETENTION_MAX_DUE_SHARE_PERCENT,
} as const;
const R = DEFAULT_RETENTION_LIMITS;
/** The `retention` section. The warning period must be shorter than the inactive period. */
const RetentionLimitsSchema = z
  .strictObject({
    enabled: z.boolean().default(R.enabled),
    inactiveMonths: positiveInt.min(MIN_RETENTION_INACTIVE_MONTHS).default(R.inactiveMonths),
    warningDays: positiveInt
      .min(MIN_RETENTION_WARNING_DAYS)
      .max(MAX_RETENTION_WARNING_DAYS)
      .default(R.warningDays),
    maxDeletesPerTick: positiveInt
      .max(MAX_RETENTION_MAX_DELETES_PER_TICK)
      .default(R.maxDeletesPerTick),
    maxClockSkewSeconds: positiveInt
      .max(MAX_RETENTION_MAX_CLOCK_SKEW_SECONDS)
      .default(R.maxClockSkewSeconds),
    maxDueSharePercent: positiveInt.max(100).default(R.maxDueSharePercent),
  })
  .refine((r) => r.warningDays < r.inactiveMonths * 28, {
    message: 'warningDays must be shorter than inactiveMonths',
  });

/**
 * Defaults of the optional `rateFetch` section (M3 security review, S12): settings of the
 * worker rate job. They match config/limits.json, which a test keeps in step.
 */
const DEFAULT_RATE_FETCH_LIMITS = {
  maxDailyMoveFactor: DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR,
} as const;
/** The `rateFetch` section. The factor is a ratio above 1, so it is a plain number, never money. */
const RateFetchLimitsSchema = z.strictObject({
  maxDailyMoveFactor: z
    .number()
    .gt(MIN_RATE_MAX_DAILY_MOVE_FACTOR)
    .max(MAX_RATE_MAX_DAILY_MOVE_FACTOR)
    .default(DEFAULT_RATE_FETCH_LIMITS.maxDailyMoveFactor),
});

/**
 * Defaults of the optional `demo` section (D36): the settings of the public demo group. The
 * switch is `DEMO_GROUP` in the env files. They match config/limits.json, which a test keeps in
 * step.
 */
const DEFAULT_DEMO_LIMITS = {
  resetHours: DEFAULT_DEMO_RESET_HOURS,
  maxEventsPerGroup: DEFAULT_DEMO_MAX_EVENTS_PER_GROUP,
  maxGroupStorageBytes: DEFAULT_DEMO_MAX_GROUP_STORAGE_BYTES,
} as const;
/** The `demo` section. */
const DemoLimitsSchema = z.strictObject({
  resetHours: positiveInt
    .min(MIN_DEMO_RESET_HOURS)
    .max(MAX_DEMO_RESET_HOURS)
    .default(DEFAULT_DEMO_LIMITS.resetHours),
  maxEventsPerGroup: positiveInt.default(DEFAULT_DEMO_LIMITS.maxEventsPerGroup),
  maxGroupStorageBytes: positiveInt.default(DEFAULT_DEMO_LIMITS.maxGroupStorageBytes),
});

/**
 * Defaults of the optional `scan` section: the budgets and limits of the receipt scan. They match
 * config/limits.json, which a test keeps in step. The provider settings (key, model, timeout,
 * queue, concurrency) are not here: they are in config/api.env.
 */
export const DEFAULT_SCAN_LIMITS = {
  perGroupPerDay: DEFAULT_SCAN_PER_GROUP_PER_DAY,
  perIp: { max: DEFAULT_SCAN_PER_IP_MAX, windowSeconds: DEFAULT_SCAN_PER_IP_WINDOW_SECONDS },
  maxImageBytes: DEFAULT_SCAN_MAX_IMAGE_BYTES,
  maxImageSide: DEFAULT_SCAN_MAX_IMAGE_SIDE,
  maxImagePixels: DEFAULT_SCAN_MAX_IMAGE_PIXELS,
  maxInFlight: DEFAULT_SCAN_MAX_IN_FLIGHT,
  maxInFlightPerIp: DEFAULT_SCAN_MAX_IN_FLIGHT_PER_IP,
  bodyDeadlineSeconds: DEFAULT_SCAN_BODY_DEADLINE_SECONDS,
  busyRetrySeconds: DEFAULT_SCAN_BUSY_RETRY_SECONDS,
  queueRetrySeconds: DEFAULT_SCAN_QUEUE_RETRY_SECONDS,
  jobTtlSeconds: DEFAULT_SCAN_JOB_TTL_SECONDS,
  maxRetainedJobs: DEFAULT_SCAN_MAX_RETAINED_JOBS,
  maxActiveJobsPerIp: DEFAULT_SCAN_MAX_ACTIVE_JOBS_PER_IP,
  maxActiveJobsPerGroup: DEFAULT_SCAN_MAX_ACTIVE_JOBS_PER_GROUP,
  maxPhotos: SCAN_MAX_PHOTOS,
  maxTotalImageBytes: DEFAULT_SCAN_MAX_TOTAL_IMAGE_BYTES,
  apiImagesPerIp: {
    max: DEFAULT_SCAN_API_IMAGES_PER_IP_MAX,
    windowSeconds: DEFAULT_SCAN_API_IMAGES_WINDOW_SECONDS,
  },
  apiImagesPerGroup: {
    max: DEFAULT_SCAN_API_IMAGES_PER_GROUP_MAX,
    windowSeconds: DEFAULT_SCAN_API_IMAGES_WINDOW_SECONDS,
  },
} as const;
const SC = DEFAULT_SCAN_LIMITS;
/** The `scan` section. */
const ScanLimitsSchema = z.strictObject({
  perGroupPerDay: positiveInt.max(MAX_SCAN_PER_GROUP_PER_DAY).default(SC.perGroupPerDay),
  perIp: Budget.default({ ...SC.perIp }),
  maxImageBytes: positiveInt.max(MAX_SCAN_IMAGE_BYTES).default(SC.maxImageBytes),
  maxImageSide: positiveInt.max(MAX_SCAN_IMAGE_SIDE).default(SC.maxImageSide),
  maxImagePixels: positiveInt.max(MAX_SCAN_IMAGE_PIXELS).default(SC.maxImagePixels),
  maxInFlight: positiveInt.default(SC.maxInFlight),
  maxInFlightPerIp: positiveInt.default(SC.maxInFlightPerIp),
  bodyDeadlineSeconds: positiveInt
    .max(MAX_UPLOAD_BODY_DEADLINE_SECONDS)
    .default(SC.bodyDeadlineSeconds),
  busyRetrySeconds: positiveInt.max(MAX_SCAN_RETRY_SECONDS).default(SC.busyRetrySeconds),
  queueRetrySeconds: positiveInt.max(MAX_SCAN_RETRY_SECONDS).default(SC.queueRetrySeconds),
  jobTtlSeconds: positiveInt
    .min(MIN_SCAN_JOB_TTL_SECONDS)
    .max(MAX_SCAN_JOB_TTL_SECONDS)
    .default(SC.jobTtlSeconds),
  maxRetainedJobs: positiveInt.max(MAX_SCAN_RETAINED_JOBS).default(SC.maxRetainedJobs),
  maxActiveJobsPerIp: positiveInt.max(MAX_SCAN_ACTIVE_JOBS).default(SC.maxActiveJobsPerIp),
  maxActiveJobsPerGroup: positiveInt.max(MAX_SCAN_ACTIVE_JOBS).default(SC.maxActiveJobsPerGroup),
  maxPhotos: positiveInt.max(SCAN_MAX_PHOTOS).default(SC.maxPhotos),
  maxTotalImageBytes: positiveInt.max(MAX_SCAN_TOTAL_IMAGE_BYTES).default(SC.maxTotalImageBytes),
  apiImagesPerIp: Budget.default({ ...SC.apiImagesPerIp }),
  apiImagesPerGroup: Budget.default({ ...SC.apiImagesPerGroup }),
});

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
    groupCreateGlobal: Budget.default({ ...DEFAULT_GROUP_CREATE_GLOBAL }),
    pinAttemptPerGroup: Budget.default({ ...DEFAULT_PIN_ATTEMPT_PER_GROUP }),
    pinAttemptPerIp: Budget.default({ ...DEFAULT_PIN_ATTEMPT_PER_IP }),
    pinCheckPerGroup: Budget.default({ ...DEFAULT_PIN_CHECK_PER_GROUP }),
    pinCheckPerIp: Budget.default({ ...DEFAULT_PIN_CHECK_PER_IP }),
    pinHashSlots: Slots.default({ ...DEFAULT_PIN_HASH_SLOTS }),
    uploadPerGroup: Budget.default({ ...DEFAULT_UPLOAD_PER_GROUP }),
    uploadPerIp: Budget.default({ ...DEFAULT_UPLOAD_PER_IP }),
    ratesPerIp: Budget.default({ ...DEFAULT_RATES_PER_IP }),
    accountPerIp: Budget.default({ ...DEFAULT_ACCOUNT_PER_IP }),
    devicePollPerIp: Budget.default({ ...DEFAULT_DEVICE_POLL_PER_IP }),
    groupDeletePerGroup: Budget.default({ ...DEFAULT_GROUP_DELETE_PER_GROUP }),
    groupDeletePerIp: Budget.default({ ...DEFAULT_GROUP_DELETE_PER_IP }),
    batchCommitEventsPerGroup: CommitBudget.default({ ...DEFAULT_BATCH_COMMIT_EVENTS_PER_GROUP }),
    batchCommitEventsPerIp: CommitBudget.default({ ...DEFAULT_BATCH_COMMIT_EVENTS_PER_IP }),
    receiptWorkPerGroup: ReceiptWorkBudget.default({ ...DEFAULT_RECEIPT_WORK_PER_GROUP }),
    receiptWorkPerIp: ReceiptWorkBudget.default({ ...DEFAULT_RECEIPT_WORK_PER_IP }),
  }),
  quota: z.strictObject({
    maxEventsPerGroup: positiveInt,
    maxMembersPerGroup: positiveInt,
    maxPushBatchBytes: positiveInt,
    maxGroupStorageBytes: positiveInt,
    maxInstanceGroups: positiveInt.default(DEFAULT_MAX_INSTANCE_GROUPS),
    maxInstanceStorageBytes: positiveInt.default(DEFAULT_MAX_INSTANCE_STORAGE_BYTES),
    maxInstanceAttachmentBytes: positiveInt.default(DEFAULT_MAX_INSTANCE_ATTACHMENT_BYTES),
    maxPinGrantsPerGroup: positiveInt.default(DEFAULT_MAX_PIN_GRANTS_PER_GROUP),
    maxAttachmentsPerGroup: positiveInt.default(DEFAULT_MAX_ATTACHMENTS_PER_GROUP),
    maxAttachmentBytesPerGroup: positiveInt.default(DEFAULT_MAX_ATTACHMENT_BYTES_PER_GROUP),
    maxOpenBatchesPerGroup: positiveInt
      .max(MAX_OPEN_BATCHES_PER_GROUP)
      .default(DEFAULT_MAX_OPEN_BATCHES_PER_GROUP),
    openBatchMaxAgeDays: positiveInt
      .max(MAX_OPEN_BATCH_MAX_AGE_DAYS)
      .default(DEFAULT_OPEN_BATCH_MAX_AGE_DAYS),
    maxBatchBytes: positiveInt.default(DEFAULT_MAX_BATCH_BYTES),
  }),
  sync: z
    .strictObject({
      maxClientClockAheadSeconds: positiveInt.default(DEFAULT_MAX_CLIENT_CLOCK_AHEAD_SECONDS),
      maxRateLookupsPerPush: positiveInt
        .max(MAX_PUSH_EVENTS)
        .default(DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH),
    })
    .default({
      maxClientClockAheadSeconds: DEFAULT_MAX_CLIENT_CLOCK_AHEAD_SECONDS,
      maxRateLookupsPerPush: DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
    }),
  stream: StreamLimitsSchema.default({ ...DEFAULT_STREAM_LIMITS, openPerIp: { ...STREAM_OPEN } }),
  upload: UploadLimitsSchema.default({ ...DEFAULT_UPLOAD_LIMITS }),
  retention: RetentionLimitsSchema.default({ ...DEFAULT_RETENTION_LIMITS }),
  scan: ScanLimitsSchema.default({ ...DEFAULT_SCAN_LIMITS, perIp: { ...SC.perIp } }),
  rateFetch: RateFetchLimitsSchema.default({ ...DEFAULT_RATE_FETCH_LIMITS }),
  demo: DemoLimitsSchema.default({ ...DEFAULT_DEMO_LIMITS }),
});

/** Validated rate limits and group quota (D25). */
export type LimitsConfig = z.infer<typeof LimitsSchema>;
/** One rate budget: `max` requests for each `windowSeconds`. */
export type RateBudget = LimitsConfig['rate']['groupCreate'];
/** Slots of slow work: how many run at once and how many may wait. */
export type WorkSlots = LimitsConfig['rate']['pinHashSlots'];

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
    groupCreateGlobal: { ...DEFAULT_GROUP_CREATE_GLOBAL },
    pinAttemptPerGroup: { ...DEFAULT_PIN_ATTEMPT_PER_GROUP },
    pinAttemptPerIp: { ...DEFAULT_PIN_ATTEMPT_PER_IP },
    pinCheckPerGroup: { ...DEFAULT_PIN_CHECK_PER_GROUP },
    pinCheckPerIp: { ...DEFAULT_PIN_CHECK_PER_IP },
    pinHashSlots: { ...DEFAULT_PIN_HASH_SLOTS },
    uploadPerGroup: { ...DEFAULT_UPLOAD_PER_GROUP },
    uploadPerIp: { ...DEFAULT_UPLOAD_PER_IP },
    ratesPerIp: { ...DEFAULT_RATES_PER_IP },
    accountPerIp: { ...DEFAULT_ACCOUNT_PER_IP },
    devicePollPerIp: { ...DEFAULT_DEVICE_POLL_PER_IP },
    groupDeletePerGroup: { ...DEFAULT_GROUP_DELETE_PER_GROUP },
    groupDeletePerIp: { ...DEFAULT_GROUP_DELETE_PER_IP },
    batchCommitEventsPerGroup: { ...DEFAULT_BATCH_COMMIT_EVENTS_PER_GROUP },
    batchCommitEventsPerIp: { ...DEFAULT_BATCH_COMMIT_EVENTS_PER_IP },
    receiptWorkPerGroup: { ...DEFAULT_RECEIPT_WORK_PER_GROUP },
    receiptWorkPerIp: { ...DEFAULT_RECEIPT_WORK_PER_IP },
  },
  quota: {
    maxEventsPerGroup: 100_000,
    maxMembersPerGroup: 200,
    maxPushBatchBytes: 1_048_576,
    maxGroupStorageBytes: 104_857_600,
    maxInstanceGroups: DEFAULT_MAX_INSTANCE_GROUPS,
    maxInstanceStorageBytes: DEFAULT_MAX_INSTANCE_STORAGE_BYTES,
    maxInstanceAttachmentBytes: DEFAULT_MAX_INSTANCE_ATTACHMENT_BYTES,
    maxPinGrantsPerGroup: DEFAULT_MAX_PIN_GRANTS_PER_GROUP,
    maxAttachmentsPerGroup: DEFAULT_MAX_ATTACHMENTS_PER_GROUP,
    maxAttachmentBytesPerGroup: DEFAULT_MAX_ATTACHMENT_BYTES_PER_GROUP,
    maxOpenBatchesPerGroup: DEFAULT_MAX_OPEN_BATCHES_PER_GROUP,
    openBatchMaxAgeDays: DEFAULT_OPEN_BATCH_MAX_AGE_DAYS,
    maxBatchBytes: DEFAULT_MAX_BATCH_BYTES,
  },
  sync: {
    maxClientClockAheadSeconds: DEFAULT_MAX_CLIENT_CLOCK_AHEAD_SECONDS,
    maxRateLookupsPerPush: DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
  },
  stream: { ...DEFAULT_STREAM_LIMITS, openPerIp: { ...STREAM_OPEN } },
  upload: { ...DEFAULT_UPLOAD_LIMITS },
  retention: { ...DEFAULT_RETENTION_LIMITS },
  scan: { ...DEFAULT_SCAN_LIMITS, perIp: { ...SC.perIp } },
  rateFetch: { ...DEFAULT_RATE_FETCH_LIMITS },
  demo: { ...DEFAULT_DEMO_LIMITS },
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
