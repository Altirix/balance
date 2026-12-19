import { readFileSync } from 'node:fs';
import {
  DEFAULT_DEMO_RESET_HOURS,
  DEMO_GROUP_MODES,
  GROUP_CREATION_MODES,
  MAX_DEMO_RESET_HOURS,
  MIN_DEMO_RESET_HOURS,
  type GroupCreationMode,
  DEFAULT_MAX_BATCH_BYTES,
  DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR,
  DEFAULT_MAX_OPEN_BATCHES_PER_GROUP,
  DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
  DEFAULT_OPEN_BATCH_MAX_AGE_DAYS,
  DEFAULT_RETENTION_MAX_DUE_SHARE_PERCENT,
  DEFAULT_RETENTION_INACTIVE_MONTHS,
  DEFAULT_RETENTION_MAX_DELETES_PER_TICK,
  DEFAULT_RETENTION_WARNING_DAYS,
  DEFAULT_SCAN_MAX_IMAGE_BYTES,
  MAX_IMPORT_BATCH_EVENTS,
  MAX_RECEIPT_ASSIGNEE_ENTRIES,
  MAX_OPEN_BATCH_MAX_AGE_DAYS,
  MAX_PUSH_EVENTS,
  MAX_RETENTION_MAX_DELETES_PER_TICK,
  MAX_RETENTION_WARNING_DAYS,
  MAX_SCAN_IMAGE_BYTES,
  MAX_SCAN_TOTAL_IMAGE_BYTES,
  SCAN_MAX_PHOTOS,
  MIN_RETENTION_INACTIVE_MONTHS,
  MIN_RETENTION_WARNING_DAYS,
} from '@balance/schema';
import { z } from 'zod/mini';
import {
  checkPlaceholders,
  envReader,
  isLoopbackHost,
  parseInteger,
  readChoice,
  readDatabaseUrl,
  readInt,
  readSwitch,
  urlPassword,
  type Env,
  type Get,
} from './env';
import { parseSsoConfig, type SsoConfig } from './accounts/sso/config';
import { parseScanConfig } from './scan/config';
import type { ScanConfig } from './scan/provider';
import { parseObjectStorageConfig, type ObjectStorageConfig } from './storage/config';

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Run modes. Only `development` may use the placeholder passwords of the example env files. */
const APP_ENVS = ['development', 'production'] as const;
type AppEnv = (typeof APP_ENVS)[number];

/** Most proxy hops the API accepts. A larger value is almost surely a typing mistake. */
const MAX_TRUSTED_PROXY_HOPS = 5;

/** Default of `API_REQUEST_TIMEOUT_SECONDS` and `API_HEADERS_TIMEOUT_SECONDS`. */
const DEFAULT_REQUEST_TIMEOUT_SECONDS = 30;

/** Largest request or headers timeout in seconds. */
const MAX_REQUEST_TIMEOUT_SECONDS = 600;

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
  /**
   * SSO sign-in to accounts (D57), from `config/sso.env`. Null when `SSO_ISSUER` is not set. Holds
   * the client secret: never log it.
   */
  sso: SsoConfig | null;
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
function parsePasskeyConfig(get: Get, issues: string[]): PasskeyConfig | null {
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
  const get = envReader(env);
  const databaseUrl = readDatabaseUrl(get, issues);
  const appEnv = readChoice(get, issues, 'API_ENV', APP_ENVS, 'production');
  if (appEnv !== 'development' && databaseUrl !== undefined) {
    checkPlaceholders(issues, [['DATABASE_URL', urlPassword(databaseUrl)]], 'API_ENV');
  }
  if (issues.length > 0 || databaseUrl === undefined) throw new ConfigError(issues);
  return { databaseUrl };
}

/**
 * Reads the demo group switch `DEMO_GROUP` (D36): `on` or `off`, default `off`. The API, the worker,
 * and the operator tool read the same key, each from its own environment. Adds an issue for any
 * other value.
 */
export function parseDemoGroup(get: Get, issues: string[]): boolean {
  return readChoice(get, issues, 'DEMO_GROUP', DEMO_GROUP_MODES, 'off') === 'on';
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
  const ackNoProxy = readSwitch(get, issues, 'API_ACK_NO_PROXY', 'false');
  if (!isLoopbackHost(host) && hops === 0 && !ackNoProxy) {
    issues.push(
      'API_HOST is not a loopback address and TRUSTED_PROXY_HOPS is 0. Behind a proxy every ' +
        'user would share one rate limit key. Set TRUSTED_PROXY_HOPS=1 when Caddy is the only way ' +
        'in, or set API_ACK_NO_PROXY=true if clients connect to the API directly',
    );
  }
  return ackNoProxy;
}

/** Request timeouts (PIN review, R2). Headers may not take longer than the whole request. */
function readTimeouts(get: Get, issues: string[]) {
  const timeout = (key: string) =>
    readInt(get, issues, key, DEFAULT_REQUEST_TIMEOUT_SECONDS, 1, MAX_REQUEST_TIMEOUT_SECONDS);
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
  const get = envReader(env);

  const portRaw = get('API_PORT');
  if (portRaw === undefined) issues.push('API_PORT is required');
  const port = portRaw === undefined ? 0 : (readInt(get, issues, 'API_PORT', 0, 1, 65535) ?? 0);
  const databaseUrl = readDatabaseUrl(get, issues);
  const logLevel = readChoice(get, issues, 'LOG_LEVEL', LOG_LEVELS, 'info', false);

  const maxBodyBytes = readInt(get, issues, 'API_MAX_BODY_BYTES', 1048576, 1, 1073741824);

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
  if (appEnv !== 'development') {
    checkPlaceholders(
      issues,
      [
        ['DATABASE_URL', databaseUrl === undefined ? null : urlPassword(databaseUrl)],
        ['POSTGRES_PASSWORD', get('POSTGRES_PASSWORD')],
        ['MINIO_ROOT_PASSWORD', get('MINIO_ROOT_PASSWORD')],
      ],
      'API_ENV',
    );
  }

  const groupCreation = readChoice(get, issues, 'GROUP_CREATION', GROUP_CREATION_MODES, 'open');
  const demoGroup = parseDemoGroup(get, issues);
  const limitsFile = get('LIMITS_FILE') ?? 'config/limits.json';
  const scan = parseScanConfig(get, issues);
  const passkey = parsePasskeyConfig(get, issues);
  const sso = parseSsoConfig(get, issues, {
    development: appEnv === 'development',
    accountsOn: passkey !== null,
  });
  const timeouts = readTimeouts(get, issues);

  if (
    issues.length > 0 ||
    databaseUrl === undefined ||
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
    databaseUrl,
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
    sso,
  };
}

const positiveInt = z.number().check(z.int(), z.positive());
const Budget = z.strictObject({ max: positiveInt, windowSeconds: positiveInt });
const Slots = z.strictObject({ running: positiveInt, queued: z.number().check(z.int(), z.gte(0)) });
/** An optional budget of `max` requests for each `windowSeconds`. */
const budget = (max: number, windowSeconds: number) => z._default(Budget, { max, windowSeconds });
/**
 * A batch commit budget (M4 security review, T1) in work units: one staged event, or
 * `BATCH_COMMIT_UNIT_BYTES` counted bytes of staged events, whichever is more. It must hold the
 * largest batch (`MAX_IMPORT_BATCH_EVENTS`), or a legal import could never commit.
 */
const commitBudget = (batches: number) =>
  z._default(
    Budget.check(
      z.refine((b) => b.max >= MAX_IMPORT_BATCH_EVENTS, {
        message: `max must be at least ${MAX_IMPORT_BATCH_EVENTS}, the largest import batch`,
      }),
    ),
    { max: batches * MAX_IMPORT_BATCH_EVENTS, windowSeconds: 3600 },
  );
/**
 * A receipt work budget (M5 security review, U1) in work units: an `expense.items_assigned` costs
 * the assignee entries of its target receipt (at least 1). It must hold one event on the largest
 * receipt (`MAX_RECEIPT_ASSIGNEE_ENTRIES`), or a legal tap could never apply.
 */
const receiptWorkBudget = () =>
  z._default(
    Budget.check(
      z.refine((b) => b.max >= MAX_RECEIPT_ASSIGNEE_ENTRIES, {
        message: `max must be at least ${MAX_RECEIPT_ASSIGNEE_ENTRIES}, the largest receipt`,
      }),
    ),
    { max: 40_000, windowSeconds: 60 },
  );

/**
 * The limits file (config/limits.json, D25). Keys with a default are optional, so an older file
 * keeps working; the defaults match config/limits.json, which a test keeps in step, and the
 * file's `_` keys explain each one.
 */
const LimitsSchema = z.strictObject({
  rate: z.strictObject({
    maxTrackedKeys: positiveInt,
    groupCreate: Budget,
    authFailure: Budget,
    pushPerGroup: Budget,
    pushPerIp: Budget,
    pullPerGroup: Budget,
    pullPerIp: Budget,
    groupCreateGlobal: budget(600, 3600),
    // Wrong PINs only: a right PIN gives its token back.
    pinAttemptPerGroup: budget(10, 900),
    pinAttemptPerIp: budget(20, 900),
    // Every request that runs scrypt, right PIN or wrong (PIN review, R1).
    pinCheckPerGroup: budget(60, 900),
    pinCheckPerIp: budget(30, 900),
    pinHashSlots: z._default(Slots, { running: 2, queued: 16 }),
    // Buckets of their own, so a burst of photos cannot lock out sync (F3).
    uploadPerGroup: budget(30, 60),
    uploadPerIp: budget(60, 60),
    ratesPerIp: budget(60, 60),
    // Account requests with no session yet (D52).
    accountPerIp: budget(30, 900),
    // Stored accounts on the whole instance (Fable review, A5).
    accountCreateGlobal: budget(600, 3600),
    // Requests of a signed-in device, for each account and each IP (Fable review, A4).
    accountSessionPerAccount: budget(120, 900),
    accountSessionPerIp: budget(240, 900),
    // A code lives 5 minutes and is polled every few seconds (D52).
    devicePollPerIp: budget(240, 600),
    groupDeletePerGroup: budget(5, 3600),
    groupDeletePerIp: budget(10, 3600),
    batchCommitEventsPerGroup: commitBudget(2),
    batchCommitEventsPerIp: commitBudget(4),
    receiptWorkPerGroup: receiptWorkBudget(),
    receiptWorkPerIp: receiptWorkBudget(),
  }),
  quota: z.strictObject({
    maxEventsPerGroup: positiveInt,
    maxMembersPerGroup: positiveInt,
    maxPushBatchBytes: positiveInt,
    maxGroupStorageBytes: positiveInt,
    maxInstanceGroups: z._default(positiveInt, 100_000),
    // 10 GiB of counted event bytes.
    maxInstanceStorageBytes: z._default(positiveInt, 10_737_418_240),
    maxInstanceAttachmentBytes: z._default(positiveInt, 10_737_418_240),
    maxPinGrantsPerGroup: z._default(positiveInt, 500),
    maxAttachmentsPerGroup: z._default(positiveInt, 500),
    // 50 MiB of attachment files in one group.
    maxAttachmentBytesPerGroup: z._default(positiveInt, 52_428_800),
    maxOpenBatchesPerGroup: z._default(
      positiveInt.check(z.lte(20)),
      DEFAULT_MAX_OPEN_BATCHES_PER_GROUP,
    ),
    openBatchMaxAgeDays: z._default(
      positiveInt.check(z.lte(MAX_OPEN_BATCH_MAX_AGE_DAYS)),
      DEFAULT_OPEN_BATCH_MAX_AGE_DAYS,
    ),
    maxBatchBytes: z._default(positiveInt, DEFAULT_MAX_BATCH_BYTES),
  }),
  sync: z.prefault(
    z.strictObject({
      maxClientClockAheadSeconds: z._default(positiveInt, 86_400),
      maxRateLookupsPerPush: z._default(
        positiveInt.check(z.lte(MAX_PUSH_EVENTS)),
        DEFAULT_MAX_RATE_LOOKUPS_PER_PUSH,
      ),
    }),
    {},
  ),
  /** Open event streams and their intervals (D08). Seconds are bounded so a typing mistake cannot stop heartbeats. */
  stream: z.prefault(
    z.strictObject({
      maxPerGroup: z._default(positiveInt, 50),
      maxPerIp: z._default(positiveInt, 20),
      maxPerIpPerGroup: z._default(positiveInt, 4),
      maxPerInstance: z._default(positiveInt, 2_000),
      openPerIp: budget(60, 60),
      heartbeatSeconds: z._default(positiveInt.check(z.lte(120)), 25),
      recheckSeconds: z._default(positiveInt.check(z.lte(600)), 30),
      pollSeconds: z._default(positiveInt.check(z.lte(60)), 2),
      retrySeconds: z._default(positiveInt.check(z.lte(600)), 3),
      busyRetrySeconds: z._default(positiveInt.check(z.lte(3_600)), 30),
      maxLifetimeSeconds: z._default(positiveInt.check(z.lte(86_400)), 3_600),
    }),
    {},
  ),
  /** Slots for attachment bodies in flight and the body deadline (M3 security review, S1). */
  upload: z.prefault(
    z.strictObject({
      maxInFlight: z._default(positiveInt, 8),
      maxInFlightPerIp: z._default(positiveInt, 2),
      bodyDeadlineSeconds: z._default(positiveInt.check(z.lte(300)), 20),
      // A body that sends nothing gives its slot back soon (Fable review, A7).
      firstByteSeconds: z._default(positiveInt.check(z.lte(300)), 3),
      busyRetrySeconds: z._default(positiveInt.check(z.lte(3_600)), 3),
    }),
    {},
  ),
  /** The inactive group rule of the worker and the warning date of the API (decision O3). */
  retention: z.prefault(
    z
      .strictObject({
        enabled: z._default(z.boolean(), true),
        inactiveMonths: z._default(
          positiveInt.check(z.gte(MIN_RETENTION_INACTIVE_MONTHS)),
          DEFAULT_RETENTION_INACTIVE_MONTHS,
        ),
        warningDays: z._default(
          positiveInt.check(z.gte(MIN_RETENTION_WARNING_DAYS), z.lte(MAX_RETENTION_WARNING_DAYS)),
          DEFAULT_RETENTION_WARNING_DAYS,
        ),
        maxDeletesPerTick: z._default(
          positiveInt.check(z.lte(MAX_RETENTION_MAX_DELETES_PER_TICK)),
          DEFAULT_RETENTION_MAX_DELETES_PER_TICK,
        ),
        maxClockSkewSeconds: z._default(positiveInt.check(z.lte(86_400)), 300),
        maxDueSharePercent: z._default(
          positiveInt.check(z.lte(100)),
          DEFAULT_RETENTION_MAX_DUE_SHARE_PERCENT,
        ),
      })
      .check(
        z.refine((r) => r.warningDays < r.inactiveMonths * 28, {
          message: 'warningDays must be shorter than inactiveMonths',
        }),
      ),
    {},
  ),
  /**
   * Budgets and limits of the receipt scan. The provider settings (key, model, timeout, queue,
   * concurrency) are in config/api.env.
   */
  scan: z.prefault(
    z.strictObject({
      perGroupPerDay: z._default(positiveInt.check(z.lte(10_000)), 20),
      perIp: budget(20, 3_600),
      maxImageBytes: z._default(
        positiveInt.check(z.lte(MAX_SCAN_IMAGE_BYTES)),
        DEFAULT_SCAN_MAX_IMAGE_BYTES,
      ),
      maxImageSide: z._default(positiveInt.check(z.lte(16_384)), 4_096),
      maxImagePixels: z._default(positiveInt.check(z.lte(50_000_000)), 8_000_000),
      maxInFlight: z._default(positiveInt, 4),
      maxInFlightPerIp: z._default(positiveInt, 1),
      bodyDeadlineSeconds: z._default(positiveInt.check(z.lte(300)), 20),
      firstByteSeconds: z._default(positiveInt.check(z.lte(300)), 3),
      busyRetrySeconds: z._default(positiveInt.check(z.lte(3_600)), 5),
      queueRetrySeconds: z._default(positiveInt.check(z.lte(3_600)), 15),
      jobTtlSeconds: z._default(positiveInt.check(z.gte(30), z.lte(3_600)), 600),
      maxRetainedJobs: z._default(positiveInt.check(z.lte(10_000)), 200),
      maxActiveJobsPerIp: z._default(positiveInt.check(z.lte(100)), 1),
      maxActiveJobsPerGroup: z._default(positiveInt.check(z.lte(100)), 2),
      maxPhotos: z._default(positiveInt.check(z.lte(SCAN_MAX_PHOTOS)), SCAN_MAX_PHOTOS),
      maxTotalImageBytes: z._default(
        positiveInt.check(z.lte(MAX_SCAN_TOTAL_IMAGE_BYTES)),
        12_000_000,
      ),
      apiImagesPerIp: budget(60, 3_600),
      apiImagesPerGroup: budget(120, 3_600),
    }),
    {},
  ),
  /** Settings of the worker rate job (M3 security review, S12). A ratio above 1, never money. */
  rateFetch: z.prefault(
    z.strictObject({
      maxDailyMoveFactor: z._default(
        z.number().check(z.gt(1), z.lte(1_000_000)),
        DEFAULT_RATE_MAX_DAILY_MOVE_FACTOR,
      ),
    }),
    {},
  ),
  /** The public demo group (D36). The switch is `DEMO_GROUP` in the env files. */
  demo: z.prefault(
    z.strictObject({
      resetHours: z._default(
        positiveInt.check(z.gte(MIN_DEMO_RESET_HOURS), z.lte(MAX_DEMO_RESET_HOURS)),
        DEFAULT_DEMO_RESET_HOURS,
      ),
      maxEventsPerGroup: z._default(positiveInt, 5_000),
      maxGroupStorageBytes: z._default(positiveInt, 5 * 1024 * 1024),
    }),
    {},
  ),
});

export type LimitsConfig = z.infer<typeof LimitsSchema>;
/** One rate budget: `max` requests for each `windowSeconds`. */
export type RateBudget = LimitsConfig['rate']['groupCreate'];
/** Slots of slow work: how many run at once and how many may wait. */
export type WorkSlots = LimitsConfig['rate']['pinHashSlots'];

/** Defaults. They match config/limits.json, which a test keeps in step. */
export const DEFAULT_LIMITS: LimitsConfig = LimitsSchema.parse({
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
});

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
