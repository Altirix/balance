import type { Context } from 'hono';

/** One validation problem in a 400 response: the field path and a short reason. */
export interface ErrorIssue {
  path: (string | number)[];
  message: string;
}

/** JSON error body of every non-2xx API response. */
export interface ErrorBody {
  error: { code: string; message: string; issues?: ErrorIssue[] };
}

/** Builds an error body. Callers never put request data or secrets in `message`. */
export function errorBody(code: string, message: string, issues?: ErrorIssue[]): ErrorBody {
  return issues === undefined ? { error: { code, message } } : { error: { code, message, issues } };
}

/** The 404 of a path that names no route, also of a route that is switched off. */
export function routeNotFound(c: Context): Response {
  return c.json(errorBody('not_found', 'Route not found.'), 404);
}
