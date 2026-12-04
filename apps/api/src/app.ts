import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { ApiConfig } from './config';
import type { Database } from './db/client';
import { errorBody } from './http/errors';
import { groupRoutes } from './routes/groups';

export type { ErrorBody } from './http/errors';

/** Dependencies of the app. Tests inject a PGlite database; `main.ts` injects node-postgres. */
export interface AppDeps {
  config: Pick<ApiConfig, 'maxBodyBytes' | 'version'>;
  db: Database;
  /**
   * Called with each unhandled error before the generic 500. Report only safe fields: database
   * errors can carry query parameters.
   */
  onUnhandledError?: (err: Error) => void;
}

/** Path prefix of every API route. */
export const API_PREFIX = '/v1';

/** Builds the Hono app with security headers, body limit, routes, and JSON errors. */
export function createApp(deps: AppDeps): Hono {
  const { config, db } = deps;
  const app = new Hono();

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
  v1.route('/', groupRoutes(db));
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
