import type { Context } from 'hono';
import type { GroupCreationMode } from '@balance/schema';
import type { z } from 'zod/mini';
import type { AuthenticatedGroup, GroupCredentials } from '../auth/group-auth';
import type { DemoSwitch } from '../routes/groups';
import type { LimitsConfig, PasskeyConfig } from '../config';
import type { Database } from '../db/client';
import type { SsoSetup } from '../accounts/sso/setup';
import type { ScanService } from '../scan/service';
import type { InstanceGuard } from '../security/instance';
import type { RateLimiter, RateLimits } from '../security/rate-limit';
import type { UploadSlots } from '../security/upload-slots';
import type { ObjectStorage } from '../storage/types';
import type { RateQuoteDirectory } from '../sync/rate-check';
import type { RefusedCommits } from '../sync/refused-commits';
import type { GroupStateLoader } from '../sync/state-loader';
import type { StreamHub } from '../sync/stream-hub';

/**
 * Who may call a route (0.6 goal 1). `app.ts` turns each class into its gate, and the access test
 * proves every class through the real app.
 */
export type AccessClass =
  /** No credentials. Each has its own IP budget or none. */
  | 'public'
  /** The public demo group link: no credentials, 404 while the switch is off. */
  | 'demo'
  /** Group create: the client sends its new token; refused when only the operator creates groups. */
  | 'group-create'
  /** Group token only, no PIN grant: the unlock route that hands out grants. */
  | 'group-token'
  /** Group token, and the PIN grant when the group has a PIN. */
  | 'group-grant'
  /** Group token and grant, and a full account session (D52). */
  | 'group-grant-session'
  /** A full account session (not a link-only one). */
  | 'account-session'
  /** Any account session, a link-only one included (D57). */
  | 'account-any-session';

/** The request budgets a route may name: middleware of `RateLimits`. */
type RateBucket =
  | 'push'
  | 'pull'
  | 'unlock'
  | 'upload'
  | 'download'
  | 'groupDelete'
  | 'rates'
  | 'account'
  | 'devicePoll';

/**
 * Hono environment of every route: what the gates of the access classes set. A group gate sets
 * the group and its credentials (hashes only); an account gate sets the account and the hash of
 * its session. Never put any hash in a response, an error, or a log.
 */
export interface ApiEnv {
  Variables: {
    group: AuthenticatedGroup;
    credentials: GroupCredentials;
    accountId: string;
    sessionHash: Uint8Array;
  };
}

export type ApiContext = Context<ApiEnv>;

/** What the handlers share: the dependencies of the app and the state of its running routes. */
export interface Api {
  db: Database;
  loader: GroupStateLoader;
  limits: LimitsConfig;
  rate: RateLimits;
  instance: InstanceGuard;
  streams: StreamHub;
  version: string;
  trustedProxyHops: number;
  groupCreation: GroupCreationMode;
  /** The clock of the app (tests set it): the account and member link dates. */
  now: () => Date;
  /** Attachment storage (D19); null: no attachment routes. */
  storage: ObjectStorage | null;
  /** Receipt scan (D20); undefined: the scan is off. */
  scan: ScanService | undefined;
  /** Passkey accounts (D52); null: off. */
  passkey: PasskeyConfig | null;
  /** SSO sign-in (D57), only with accounts; null: off. */
  sso: SsoSetup | null;
  /** The public demo group switch (D36); undefined: off. */
  demo: DemoSwitch | undefined;
  onUnhandledError: ((err: Error) => void) | undefined;
  /** Refused import commits of this process (M4 security review, T1). */
  refusedCommits: RefusedCommits;
  /** Currencies the rate table ever held (M4 review, T5). */
  rateQuotes: RateQuoteDirectory;
  /** Attachment bodies in flight (S1), and the uploads of each object key in this process. */
  uploadSlots: UploadSlots;
  uploadsInFlight: Map<string, Promise<unknown>>;
  /** Scan bodies in flight, the scan IP budget, and the drop mark of each upload (U12). */
  scanSlots: UploadSlots;
  scanPerIp: RateLimiter;
  scanMarks: WeakMap<Request, number>;
  /** Stream opens of each client IP. Its own bucket: it never uses the pull budget (F3). */
  streamOpens: RateLimiter;
}

type Schema = z.ZodMiniType;

/** One row of the route table (`routes/table.ts`). Paths are under `/v1`. */
interface RouteRow<I> {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  access: AccessClass;
  /** The request budget, taken after the access check. */
  rate?: RateBucket;
  /** The public demo group refuses it with 403 `demo_refused`, before the budget (D36). */
  demoRefused?: true;
  /**
   * The JSON body schema; a body of another type gets 415, a bad one 400. `raw`: the handler
   * reads the body in chunks under its own cap, so the JSON body limit does not apply.
   */
  body?: Schema | 'raw';
  /**
   * A bad body gets the Zod issues in its 400. Only for bodies with no secret in them: by default
   * every body problem is one fixed 400, as bodies hold PINs, tokens, grants, sessions and codes.
   */
  issues?: true;
  /** The query schema; a bad query gets 400. */
  query?: Schema;
  /** The route exists only while this is true: else 404, before any credential is read. */
  when?: (api: Api, c: ApiContext) => boolean;
  /** The handler, with the parsed body or query. */
  run(c: ApiContext, api: Api, input: I): Response | Promise<Response>;
}

export type Route = RouteRow<unknown>;

/** A table row whose handler gets what its body or query schema parses. */
export function route<S extends Schema>(
  row: RouteRow<z.infer<S>> & ({ body: S } | { query: S }),
): Route;
export function route(row: RouteRow<undefined> & { body?: 'raw'; query?: undefined }): Route;
export function route(row: Route): Route {
  return row;
}

/** A feature that the `when` of a route made sure of: its storage, scan service, or SSO. */
export function feature<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('The route of a feature that is off');
  return value;
}
