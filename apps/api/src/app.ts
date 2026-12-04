import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import type { ApiConfig } from './config';

export interface AppDeps {
  config: Pick<ApiConfig, 'maxBodyBytes' | 'version'>;
}

export const API_PREFIX = '/v1';

export interface ErrorBody {
  error: { code: string; message: string };
}

function errorBody(code: string, message: string): ErrorBody {
  return { error: { code, message } };
}

export function createApp(deps: AppDeps): Hono {
  const { config } = deps;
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
  app.route(API_PREFIX, v1);

  app.notFound((c) => c.json(errorBody('not_found', 'Route not found.'), 404));

  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      return c.json(errorBody('http_error', err.message || 'Request failed.'), err.status);
    }
    // Never echo error details or request data to the client.
    return c.json(errorBody('internal_error', 'Internal server error.'), 500);
  });

  return app;
}
