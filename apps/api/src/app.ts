import { utcDate } from '@balance/core';
import { DATA_REJECTED_CODE } from '@balance/schema';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { SsoSetup } from './accounts/sso/setup';
import { accountAuth, sessionAccountId } from './auth/account-auth';
import { groupAuth } from './auth/group-auth';
import { DEFAULT_LIMITS, type ApiConfig, type LimitsConfig, type PasskeyConfig } from './config';
import type { Database } from './db/client';
import { isInputDataError } from './db/storable';
import { refuseInDemo } from './demo/refuse';
import { errorBody, Refusal, refusalResponse, routeNotFound } from './http/errors';
import { parseJsonBody, toIssues } from './http/request';
import type { AccessClass, ApiEnv, Route } from './http/route';
import type { DemoSwitch } from './routes/groups';
import { ROUTES } from './routes/table';
import type { ScanService } from './scan/service';
import { sameOriginOnly } from './security/cors';
import { createInstanceGuard, InstanceFullError, instanceFullResponse } from './security/instance';
import { BATCH_TOO_LARGE_CODE, QuotaExceededError, quotaResponse } from './security/quota';
import { createRateLimiter, createRateLimits, createUploadSlots } from './security/rate-limit';
import type { ObjectStorage } from './storage/types';
import { RateQuoteDirectory } from './sync/rate-check';
import { RefusedCommits } from './sync/refused-commits';
import { createFoldingStateLoader, type GroupStateLoader } from './sync/state-loader';
import { createStreamHub, streamSettings, type StreamHub } from './sync/stream-hub';

export interface AppDeps {
  config: Pick<ApiConfig, 'maxBodyBytes' | 'version'> &
    Partial<Pick<ApiConfig, 'trustedProxyHops' | 'groupCreation'>>;
  limits?: LimitsConfig;
  now?: () => number;
  db: Database;
  /** Report only safe fields. */
  onUnhandledError?: (err: Error) => void;
  stateLoader?: GroupStateLoader;
  /** Left out: no attachment routes. */
  storage?: ObjectStorage;
  /** Left out: a hub that polls the heads. */
  streamHub?: StreamHub;
  /** Left out: off. The caller closes it. */
  scan?: ScanService;
  /** Left out: off; member links are still enforced. */
  passkey?: PasskeyConfig | null;
  sso?: SsoSetup | null;
  /** Demo refusals follow the group row, not this switch. */
  demo?: DemoSwitch;
  /** Left out: no push notifications (D61). */
  push?: boolean;
}

const API_PREFIX = '/v1';

function createApi(deps: AppDeps) {
  const { db, now } = deps;
  const limits = deps.limits ?? DEFAULT_LIMITS;
  const trustedProxyHops = deps.config.trustedProxyHops ?? 0;
  const maxKeys = limits.rate.maxTrackedKeys;
  const streams: StreamHub =
    deps.streamHub ?? createStreamHub({ db, settings: streamSettings(limits.stream), now });
  return {
    db,
    loader: deps.stateLoader ?? createFoldingStateLoader(),
    limits,
    rate: createRateLimits({ limits: limits.rate, trustedProxyHops, now }),
    instance: createInstanceGuard({ quota: limits.quota, now }),
    streams,
    version: deps.config.version,
    trustedProxyHops,
    groupCreation: deps.config.groupCreation ?? 'open',
    now: now === undefined ? () => new Date() : () => new Date(now()),
    storage: deps.storage ?? null,
    scan: deps.scan,
    passkey: deps.passkey ?? null,
    sso: deps.sso ?? null,
    demo: deps.demo,
    push: deps.push ?? false,
    onUnhandledError: deps.onUnhandledError,
    refusedCommits: new RefusedCommits(),
    rateQuotes: new RateQuoteDirectory(now),
    uploadSlots: createUploadSlots(limits.upload),
    uploadsInFlight: new Map<string, Promise<unknown>>(),
    scanSlots: createUploadSlots(limits.scan),
    scanPerIp: createRateLimiter({ budget: limits.scan.perIp, maxKeys, now }),
    /** Drop marks of each upload (U12). */
    scanMarks: new WeakMap<Request, number>(),
    /** Never the pull budget (F3). */
    streamOpens: createRateLimiter({ budget: limits.stream.openPerIp, maxKeys, now }),
  };
}

export type Api = ReturnType<typeof createApi>;

/** Failed-auth budgets charge only failures, so a valid token is never refused by them (F3). */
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

const sessionGate =
  (api: Api): MiddlewareHandler<ApiEnv> =>
  async (c, next) => {
    const accountId = await sessionAccountId(api.db, c);
    if (accountId === null) return refusalResponse(c, 'session_invalid');
    c.set('accountId', accountId);
    await next();
  };

/** Order: `when` (else 404), gate, demo refusal, budget, input, `run`. */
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
      const parsed = await parseJsonBody(c, body, { secret: row.issues !== true });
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

/** Not a control: it calls `next()` before the body arrives when `Content-Length` is set (R2). */
function jsonBodyLimit(maxSize: number): MiddlewareHandler {
  const limit = bodyLimit({
    maxSize,
    onError: (c) => c.json(errorBody(BATCH_TOO_LARGE_CODE, 'Request body is too large.'), 413),
  });
  const raw = ROUTES.filter((r) => r.body === 'raw').map((r) => ({
    method: r.method,
    path: new RegExp(`^${API_PREFIX}${r.path.replace(/:[a-zA-Z]+/g, '[^/]+')}$`),
  }));
  return (c, next) =>
    raw.some((r) => c.req.method === r.method && r.path.test(c.req.path)) ? next() : limit(c, next);
}

export function createApp(deps: AppDeps): Hono {
  const api = createApi(deps);
  const app = new Hono();

  app.use('*', sameOriginOnly(deps.passkey?.origin ?? null));
  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });
  app.use('*', jsonBodyLimit(deps.config.maxBodyBytes));

  const v1 = new Hono<ApiEnv>();
  const gates = accessGates(api);
  for (const row of ROUTES) mount(v1, api, gates, row);
  app.route(API_PREFIX, v1);
  app.notFound(routeNotFound);

  app.onError((err, c) => {
    if (err instanceof Refusal) return refusalResponse(c, err.code, err.retryAfterSeconds);
    if (err instanceof QuotaExceededError) return quotaResponse(c, err);
    if (err instanceof InstanceFullError) return instanceFullResponse(c);
    if (err instanceof HTTPException && err.status < 500) {
      return c.json(errorBody('http_error', err.message || 'Request failed.'), err.status);
    }
    // Input data exceptions are the client's: fixed text, no detail.
    if (isInputDataError(err)) {
      return c.json(errorBody(DATA_REJECTED_CODE, 'A value in the request cannot be stored.'), 422);
    }
    deps.onUnhandledError?.(err);
    // Never echo error details or request data to the client.
    return c.json(errorBody('internal_error', 'Internal server error.'), 500);
  });

  return app;
}
