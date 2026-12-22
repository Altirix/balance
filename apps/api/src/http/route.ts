import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod/mini';
import type { Api } from '../app';
import type { AuthenticatedGroup, GroupCredentials } from '../auth/group-auth';
import type { RateLimits } from '../security/rate-limit';
import { errorBody } from './errors';

export type { Api } from '../app';

/** `app.ts` turns each class into its gate; the access test proves each through the real app. */
export type AccessClass =
  | 'public'
  | 'demo'
  | 'group-create'
  | 'group-token'
  | 'group-grant'
  | 'group-grant-session'
  | 'account-session'
  | 'account-any-session';

/** Never put any hash in a response, an error, or a log. */
export interface ApiEnv {
  Variables: {
    group: AuthenticatedGroup;
    credentials: GroupCredentials;
    accountId: string;
    sessionHash: Uint8Array;
  };
}

export type ApiContext = Context<ApiEnv>;

/** Answers a request that a route turns down itself. */
export const reject = (c: ApiContext, code: string, text: string, status: ContentfulStatusCode) =>
  c.json(errorBody(code, text), status);

type Schema = z.ZodMiniType;

type RateBucket = keyof RateLimits &
  (
    | 'push'
    | 'pull'
    | 'unlock'
    | 'upload'
    | 'download'
    | 'groupDelete'
    | 'rates'
    | 'account'
    | 'devicePoll'
  );

interface Options {
  /** Taken after the access check. */
  rate?: RateBucket;
  /** 403 `demo_refused` in the demo group, before the budget (D36). */
  demoRefused?: true;
  /** Zod issues in the 400; only for bodies with no secret in them. */
  issues?: true;
  /** Else 404, before any credential is read. */
  when?: (api: Api, c: ApiContext) => boolean;
}

/** A method type, so a narrower handler fits the table (bivariant parameters). */
type Run<I> = { run(c: ApiContext, api: Api, input: I): Response | Promise<Response> }['run'];

export interface Route extends Options {
  method: (typeof METHODS)[number];
  path: string;
  access: AccessClass;
  /** JSON schema (415 / 400), or `raw`: the handler reads the body under its own cap. */
  body?: Schema | 'raw';
  query?: Schema;
  run: Run<unknown>;
}

const METHODS = ['GET', 'POST', 'PUT'] as const;
type At = `${(typeof METHODS)[number]} /${string}`;

export function route<S extends Schema>(
  at: At,
  access: AccessClass,
  run: Run<z.infer<S>>,
  options: Options & ({ body: S } | { query: S }),
): Route;
export function route(
  at: At,
  access: AccessClass,
  run: Run<undefined>,
  options?: Options & { body?: 'raw' },
): Route;
export function route(
  at: At,
  access: AccessClass,
  run: Run<never>,
  options: Options & { body?: Schema | 'raw'; query?: Schema } = {},
): Route {
  const method = METHODS.find((m) => at.startsWith(`${m} `)) ?? 'GET';
  return { method, path: at.slice(method.length + 1), access, ...options, run };
}

/** A feature that the route's `when` made sure of. */
export function feature<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('The route of a feature that is off');
  return value;
}
