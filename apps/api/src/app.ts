import { DATA_REJECTED_CODE } from '@balance/schema';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { SsoSetup } from './accounts/sso/setup';
import { accountAuth, sessionAccountId, sessionInvalid } from './auth/account-auth';
import { groupAuth } from './auth/group-auth';
import { DEFAULT_LIMITS, type ApiConfig, type LimitsConfig, type PasskeyConfig } from './config';
import type { Database } from './db/client';
import { isInputDataError } from './db/storable';
import { refuseInDemo } from './demo/refuse';
import { errorBody, routeNotFound } from './http/errors';
import { parseJsonBody, toIssues } from './http/request';
import type { AccessClass, Api, ApiEnv, Route } from './http/route';
import { utcDate } from './local-date';
import type { DemoSwitch } from './routes/groups';
import { refusalResponse } from './routes/refusals';
import { ROUTES } from './routes/table';
import type { ScanService } from './scan/service';
import { sameOriginOnly } from './security/cors';
import { createInstanceGuard } from './security/instance';
import { BATCH_TOO_LARGE_CODE } from './security/quota';
import { createRateLimiter, createRateLimits } from './security/rate-limit';
import { createUploadSlots } from './security/upload-slots';
import type { ObjectStorage } from './storage/types';
import { RateQuoteDirectory } from './sync/rate-check';
import { RefusedCommits } from './sync/refused-commits';
import { createFoldingStateLoader, type GroupStateLoader } from './sync/state-loader';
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

/** The shared state of the routes of one app. */
function createApi(deps: AppDeps): Api {
  const { db, now } = deps;
  const limits = deps.limits ?? DEFAULT_LIMITS;
  const trustedProxyHops = deps.config.trustedProxyHops ?? 0;
  const maxKeys = limits.rate.maxTrackedKeys;
  return {
    db,
    loader: deps.stateLoader ?? createFoldingStateLoader(),
    limits,
    rate: createRateLimits({ limits: limits.rate, trustedProxyHops, now }),
    instance: createInstanceGuard({ quota: limits.quota, now }),
    streams:
      deps.streamHub ?? createStreamHub({ db, settings: streamSettings(limits.stream), now }),
    version: deps.config.version,
    trustedProxyHops,
    groupCreation: deps.config.groupCreation ?? 'open',
    now: now === undefined ? () => new Date() : () => new Date(now()),
    storage: deps.storage ?? null,
    scan: deps.scan,
    passkey: deps.passkey ?? null,
    sso: deps.sso ?? null,
    demo: deps.demo,
    onUnhandledError: deps.onUnhandledError,
    refusedCommits: new RefusedCommits(),
    rateQuotes: new RateQuoteDirectory(now),
    uploadSlots: createUploadSlots(limits.upload),
    uploadsInFlight: new Map(),
    scanSlots: createUploadSlots(limits.scan),
    scanPerIp: createRateLimiter({ budget: limits.scan.perIp, maxKeys, now }),
    scanMarks: new WeakMap(),
    streamOpens: createRateLimiter({ budget: limits.stream.openPerIp, maxKeys, now }),
  };
}

/**
 * The gate of each access class. The failed-auth budget lives in the group and account gates: it
 * charges only requests that fail auth, so a valid token is never refused by it (F3).
 */
function accessGates(api: Api): Record<AccessClass, MiddlewareHandler<ApiEnv> | null> {
  const { db, rate } = api;
  const today = () => utcDate(api.now());
  const withGrant = groupAuth(db, rate);
  return {
    public: null,
    demo: null,
    'group-create': null,
    'group-token': groupAuth(db, rate, { requireGrant: false }),
    'group-grant': withGrant,
    // The session is checked after the demo refusal and the budget (`sessionGate`).
    'group-grant-session': withGrant,
    'account-session': accountAuth(db, rate, { linkOnly: false, today }),
    'account-any-session': accountAuth(db, rate, { linkOnly: true, today }),
  };
}

/** A member action (D52) needs the account of a full session. Charges no budget. */
const sessionGate =
  (api: Api): MiddlewareHandler<ApiEnv> =>
  async (c, next) => {
    const accountId = await sessionAccountId(api.db, c);
    if (accountId === null) return sessionInvalid(c);
    c.set('accountId', accountId);
    await next();
  };

/** Wires one row of the route table (see `routes/table.ts` for the order of its steps). */
function mount(v1: Hono<ApiEnv>, api: Api, gates: ReturnType<typeof accessGates>, row: Route) {
  const { when, rate } = row;
  const steps: MiddlewareHandler<ApiEnv>[] = [];
  if (when !== undefined) {
    steps.push(async (c, next) => {
      if (!when(api, c)) return routeNotFound(c);
      await next();
    });
  }
  const gate = gates[row.access];
  if (gate !== null) steps.push(gate);
  if (row.demoRefused === true) steps.push(refuseInDemo());
  if (rate !== undefined) steps.push(api.rate[rate]);
  if (row.access === 'group-grant-session') steps.push(sessionGate(api));
  v1.on(row.method, [row.path], ...steps, async (c) => {
    const { body, query } = row;
    if (body !== undefined && body !== 'raw') {
      const parsed = await parseJsonBody(c, body, { secret: row.secret === true });
      return parsed.ok ? row.run(c, api, parsed.data) : parsed.response;
    }
    if (query !== undefined) {
      const parsed = query.safeParse(c.req.query());
      if (parsed.success) return row.run(c, api, parsed.data);
      return c.json(errorBody('invalid_request', 'Query is invalid.', toIssues(parsed.error)), 400);
    }
    return row.run(c, api, undefined);
  });
}

/** A pattern that matches the full path of a route under the API prefix, one segment per param. */
function routePattern(path: string): RegExp {
  return new RegExp(`^${API_PREFIX}${path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`);
}

/**
 * The JSON body limit, except on the routes that read a raw body in chunks under their own caps
 * (the attachment upload, up to 2 MiB, and the scan photos). This limit calls `next()` before the
 * body arrives when `Content-Length` is set (PIN review, R2), so it is no control for any route.
 */
function jsonBodyLimit(maxSize: number): MiddlewareHandler {
  const limit = bodyLimit({
    maxSize,
    onError: (c) => c.json(errorBody(BATCH_TOO_LARGE_CODE, 'Request body is too large.'), 413),
  });
  const raw = ROUTES.filter((r) => r.body === 'raw').map((r) => ({
    method: r.method,
    path: routePattern(r.path),
  }));
  return (c, next) =>
    raw.some((r) => c.req.method === r.method && r.path.test(c.req.path)) ? next() : limit(c, next);
}

/** Builds the Hono app with security headers, body limit, routes, and JSON errors. */
export function createApp(deps: AppDeps): Hono {
  const api = createApi(deps);
  const app = new Hono();

  // The passkey origin is the public origin of the site, when accounts are on.
  app.use('*', sameOriginOnly(deps.passkey?.origin ?? null));
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    // A route that sets its own cache policy (the public rate table) keeps it.
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });
  app.use('*', jsonBodyLimit(deps.config.maxBodyBytes));

  const v1 = new Hono<ApiEnv>();
  const gates = accessGates(api);
  for (const row of ROUTES) mount(v1, api, gates, row);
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
