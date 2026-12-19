import { DATA_REJECTED_CODE } from '@balance/schema';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { DEFAULT_LIMITS, type ApiConfig, type LimitsConfig, type PasskeyConfig } from './config';
import type { Database } from './db/client';
import { isInputDataError } from './db/storable';
import { errorBody, routeNotFound } from './http/errors';
import { attachmentRoutes, ATTACHMENT_PATH } from './routes/attachments';
import type { SsoSetup } from './accounts/sso/setup';
import { accountRoutes } from './routes/accounts';
import { eventRoutes } from './routes/events';
import { memberLinkRoutes } from './routes/member-links';
import { groupDeleteRoutes } from './routes/group-delete';
import { groupSecurityRoutes } from './routes/group-security';
import { groupRoutes } from './routes/groups';
import { streamRoutes } from './routes/stream';
import { rateRoutes } from './routes/rates';
import { demoRoutes, type DemoSwitch } from './routes/demo';
import { demoQuota } from './demo/reset';
import { scanRoutes, SCAN_PATH } from './routes/scan';
import { declareAccess } from './auth/access';
import { sameOriginOnly } from './security/cors';
import { createInstanceGuard } from './security/instance';
import { createRateLimits, type RateLimits } from './security/rate-limit';
import { BATCH_TOO_LARGE_CODE } from './security/quota';
import type { ScanService } from './scan/service';
import type { ObjectStorage } from './storage/types';
import { RateQuoteDirectory } from './sync/rate-check';
import { RefusedCommits } from './sync/refused-commits';
import { createFoldingStateLoader, type GroupStateLoader } from './sync/state-loader';
import { refusalResponse } from './routes/refusals';
import { createStreamHub, streamSettings, type StreamHub } from './sync/stream-hub';

/** Dependencies of the app. Tests inject a PGlite database; `main.ts` injects node-postgres. */
export interface AppDeps {
  config: Pick<ApiConfig, 'maxBodyBytes' | 'version'> &
    Partial<Pick<ApiConfig, 'trustedProxyHops' | 'groupCreation'>>;
  /** Rate limits and group quota. Defaults to `DEFAULT_LIMITS`. Tests may pass looser ones. */
  limits?: LimitsConfig;
  /** Clock in milliseconds for the rate limiters. For tests. */
  now?: () => number;
  db: Database;
  /**
   * Called with each unhandled error before the generic 500. Report only safe fields: database
   * errors can carry query parameters.
   */
  onUnhandledError?: (err: Error) => void;
  /** Source of projected group state for push validation. Defaults to a folding loader. */
  stateLoader?: GroupStateLoader;
  /**
   * Object storage for attachment files (D19). The attachment routes exist only when this is set,
   * so a test of other routes needs no storage. `main.ts` always sets it.
   */
  storage?: ObjectStorage;
  /**
   * Live update streams (D08). `main.ts` passes a hub with the shared LISTEN connection
   * and closes it on shutdown. Left out, the app makes a hub that polls the heads.
   */
  streamHub?: StreamHub;
  /**
   * Receipt scan (D20). Left out: the scan is off, the scan routes answer 404, and
   * `GET /v1/scan/status` says `enabled: false`. `main.ts` sets it only when `SCAN_PROVIDER` is
   * set. The caller closes it on shutdown.
   */
  scan?: ScanService;
  /**
   * Passkey accounts (D52), from `PASSKEY_ORIGIN`. Left out: off. The account routes answer 404
   * and `GET /v1/instance` says `accounts: false`. Member links are kept and still enforced.
   */
  passkey?: PasskeyConfig | null;
  /**
   * SSO sign-in (D57), from `config/sso.env`. Left out: off. Needs `passkey`: SSO signs in to
   * accounts. `GET /v1/instance` then names the provider.
   */
  sso?: SsoSetup | null;
  /**
   * The public demo group (D36). Left out or off: no demo route, no start page entry. `main.ts`
   * sets it from `DEMO_GROUP`. The refusals of a demo group follow the group row, not this switch.
   */
  demo?: DemoSwitch;
}

/** Path prefix of every API route. */
const API_PREFIX = '/v1';

/** A pattern that matches the full path of a route under the API prefix, one segment per param. */
function routePattern(path: string): RegExp {
  return new RegExp(`^${API_PREFIX}${path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`);
}

/** A clock of dates from a clock in milliseconds, for the routes that take one. */
function dateClock(now?: () => number): (() => Date) | undefined {
  return now && (() => new Date(now()));
}

/**
 * Accounts (D52) and member links. The account routes need a passkey origin; the link routes and
 * the locks of linked members stay when accounts are turned off.
 */
function accountAndLinkRoutes(
  db: Database,
  loader: GroupStateLoader,
  rate: RateLimits,
  accounts: Pick<AppDeps, 'passkey' | 'sso'>,
  now: (() => Date) | undefined,
): Hono {
  const routes = new Hono();
  const { passkey, sso } = accounts;
  if (passkey != null) routes.route('/', accountRoutes(db, rate, { passkey, sso, now }));
  routes.route('/', memberLinkRoutes(db, loader, rate, { now }));
  return routes;
}

/** The account parts of `GET /v1/instance`: accounts (D52), and SSO (D57) only with accounts. */
function instanceAccounts(deps: Pick<AppDeps, 'passkey' | 'sso'>) {
  const accounts = deps.passkey != null;
  const sso = accounts ? (deps.sso ?? null) : null;
  return {
    accounts,
    ...(sso === null ? {} : { sso: { name: sso.config.name, only: sso.config.only } }),
  };
}

/** Builds the Hono app with security headers, body limit, routes, and JSON errors. */
export function createApp(deps: AppDeps): Hono {
  const { config, db } = deps;
  const loader = deps.stateLoader ?? createFoldingStateLoader();
  const limits = deps.limits ?? DEFAULT_LIMITS;
  const hops = config.trustedProxyHops ?? 0;
  const rate = createRateLimits({ limits: limits.rate, trustedProxyHops: hops, now: deps.now });
  const instance = createInstanceGuard({ quota: limits.quota, now: deps.now });
  const streams =
    deps.streamHub ??
    createStreamHub({ db, settings: streamSettings(limits.stream), now: deps.now });
  const maxClockAheadMs = limits.sync.maxClientClockAheadSeconds * 1000;
  const app = new Hono();
  const nowDate = dateClock(deps.now);

  // The passkey origin is the public origin of the site, when accounts are on.
  app.use('*', sameOriginOnly(deps.passkey?.origin ?? null));

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    // A route that sets its own cache policy (the public rate table) keeps it.
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  const jsonBodyLimit = bodyLimit({
    maxSize: config.maxBodyBytes,
    onError: (c) => c.json(errorBody(BATCH_TOO_LARGE_CODE, 'Request body is too large.'), 413),
  });
  // The attachment upload (up to 2 MiB) and the scan photos are raw files above the JSON limit.
  // Their routes read the body in chunks and stop at their own limits. This limit calls `next()`
  // before the body arrives when `Content-Length` is set (PIN review, R2), so it is no control for
  // any route.
  const uploadPath = routePattern(ATTACHMENT_PATH);
  const scanUploadPath = routePattern(SCAN_PATH);
  const bodyLimitUnlessUpload: MiddlewareHandler = (c, next) =>
    (c.req.method === 'PUT' && uploadPath.test(c.req.path)) ||
    (c.req.method === 'POST' && scanUploadPath.test(c.req.path))
      ? next()
      : jsonBodyLimit(c, next);
  app.use('*', bodyLimitUnlessUpload);

  const v1 = new Hono();
  v1.get('/healthz', declareAccess('public'), (c) =>
    c.json({ status: 'ok', version: config.version }),
  );
  // The failed-auth budget lives in `groupAuth`: it charges only requests that fail auth, so a
  // valid token is never refused by it (F3). The health check has no auth and no budget.
  v1.route(
    '/',
    groupRoutes(db, loader, limits.quota, rate, {
      maxClockAheadMs,
      instance,
      retention: limits.retention,
      groupCreation: config.groupCreation ?? 'open',
      ...instanceAccounts(deps),
      ...(deps.demo === undefined
        ? {}
        : { demo: { ...deps.demo, resetHours: limits.demo.resetHours } }),
    }),
  );
  v1.route(
    '/',
    eventRoutes(db, loader, limits.quota, rate, {
      maxClockAheadMs,
      instance,
      onAppended: (groupId, seq) => streams.appended(groupId, seq),
      refusedCommits: new RefusedCommits(),
      rateQuotes: new RateQuoteDirectory(deps.now),
      maxRateLookups: limits.sync.maxRateLookupsPerPush,
      demoQuota: demoQuota(limits),
    }),
  );
  // Live update stream (D08): head seq notices only. Its caps never refuse a pull (F3).
  v1.route(
    '/',
    streamRoutes(db, streams, rate, {
      trustedProxyHops: hops,
      openPerIp: limits.stream.openPerIp,
      maxTrackedKeys: limits.rate.maxTrackedKeys,
      busyRetrySeconds: limits.stream.busyRetrySeconds,
      now: deps.now,
    }),
  );
  v1.route('/', accountAndLinkRoutes(db, loader, rate, deps, nowDate));
  // Group PIN (D03) and link rotation (D26).
  v1.route('/', groupSecurityRoutes(db, limits.quota, rate, { scan: deps.scan }));
  // Group delete (D27) and "Keep group" of the inactive group rule (O3).
  v1.route(
    '/',
    groupDeleteRoutes(db, loader, rate, {
      storage: deps.storage ?? null,
      retention: limits.retention,
      onPurgeError: deps.onUnhandledError,
      scan: deps.scan,
    }),
  );
  // Public rate table filled by the worker (D12). Clients never call the provider.
  v1.route('/', rateRoutes(db, rate));
  // The link of the public demo group (D36). 404 while the switch is off.
  if (deps.demo !== undefined) v1.route('/', demoRoutes(db, loader, limits, rate, deps.demo));
  // Receipt scan (D20): the status read always exists. The job routes need a scan service.
  v1.route(
    '/',
    scanRoutes(db, deps.scan, rate, {
      trustedProxyHops: hops,
      limits: limits.scan,
      maxTrackedKeys: limits.rate.maxTrackedKeys,
      now: deps.now,
    }),
  );
  if (deps.storage !== undefined) {
    v1.route(
      '/',
      attachmentRoutes(db, limits.quota, rate, {
        storage: deps.storage,
        instance,
        upload: limits.upload,
        trustedProxyHops: hops,
      }),
    );
  }
  app.route(API_PREFIX, v1);

  app.notFound(routeNotFound);

  app.onError((err, c) => {
    const refused = refusalResponse(c, err);
    if (refused !== null) return refused;
    // A client error of the framework (malformed JSON, a bad path) keeps its fixed library text.
    // A server error of the framework is an internal error like any other.
    if (err instanceof HTTPException && err.status < 500) {
      return c.json(errorBody('http_error', err.message || 'Request failed.'), err.status);
    }
    // A database data exception caused by request input is the client's problem, never a 500.
    // Stable code, fixed text, no detail.
    if (isInputDataError(err)) {
      return c.json(errorBody(DATA_REJECTED_CODE, 'A value in the request cannot be stored.'), 422);
    }
    deps.onUnhandledError?.(err);
    // Never echo error details or request data to the client.
    return c.json(errorBody('internal_error', 'Internal server error.'), 500);
  });

  return app;
}
