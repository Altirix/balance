import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { DEFAULT_LIMITS, type ApiConfig, type LimitsConfig } from './config';
import type { Database } from './db/client';
import { errorBody } from './http/errors';
import { eventRoutes } from './routes/events';
import { groupRoutes } from './routes/groups';
import { cors } from './security/cors';
import { createRateLimits } from './security/rate-limit';
import { createFoldingStateLoader, type GroupStateLoader } from './sync/state-loader';

export type { ErrorBody } from './http/errors';

/** Dependencies of the app. Tests inject a PGlite database; `main.ts` injects node-postgres. */
export interface AppDeps {
  config: Pick<ApiConfig, 'maxBodyBytes' | 'version'> &
    Partial<Pick<ApiConfig, 'trustProxy' | 'corsAllowedOrigins'>>;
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
}

/** Path prefix of every API route. */
export const API_PREFIX = '/v1';

/** Builds the Hono app with security headers, body limit, routes, and JSON errors. */
export function createApp(deps: AppDeps): Hono {
  const { config, db } = deps;
  const loader = deps.stateLoader ?? createFoldingStateLoader();
  const limits = deps.limits ?? DEFAULT_LIMITS;
  const rate = createRateLimits({
    limits: limits.rate,
    trustProxy: config.trustProxy ?? false,
    now: deps.now,
  });
  const app = new Hono();

  // Same-origin by default. Self-hosters that split origins list them in config.
  app.use('*', cors(config.corsAllowedOrigins ?? []));

  app.use('*', async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cache-Control', 'no-store');
  });

  app.use(
    '*',
    bodyLimit({
      maxSize: config.maxBodyBytes,
      onError: (c) => c.json(errorBody('payload_too_large', 'Request body is too large.'), 413),
    }),
  );

  const v1 = new Hono();
  v1.get('/healthz', (c) => c.json({ status: 'ok', version: config.version }));
  // Failed auth budget for every route but the health check. Health must work for monitors.
  v1.use('*', async (c, next) =>
    c.req.path === `${API_PREFIX}/healthz` ? next() : rate.authFailure(c, next),
  );
  v1.on('POST', '/groups', rate.groupCreate);
  v1.route('/', groupRoutes(db, loader, limits.quota));
  v1.route('/', eventRoutes(db, loader, limits.quota, rate));
  app.route(API_PREFIX, v1);

  app.notFound((c) => c.json(errorBody('not_found', 'Route not found.'), 404));

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json(errorBody('http_error', err.message || 'Request failed.'), err.status);
    }
    deps.onUnhandledError?.(err);
    // Never echo error details or request data to the client.
    return c.json(errorBody('internal_error', 'Internal server error.'), 500);
  });

  return app;
}
