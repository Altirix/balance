import { isRecord } from '../db/record';
import {
  ACCOUNT_REQUIRED_CODE,
  ACCOUNT_SESSION_HEADER,
  DEMO_REFUSED_CODE,
  DeleteGroupResponse,
  DemoInfo,
  DemoResponse,
  RatesResponse,
  EVENTS_REJECTED_CODE,
  GROUP_DELETED_CODE,
  GroupSecurityResponse,
  InstanceResponse,
  KeepGroupResponse,
  MemberLinksResponse,
  PIN_GRANT_HEADER,
  PIN_INCORRECT_CODE,
  PIN_REQUIRED_CODE,
  PullResponse,
  PushRejectedResponse,
  PushResponse,
  type ClientEvent,
  type PushResult,
  type StoredEvent,
} from '@balance/schema';
import { API_BASE_URL, API_PREFIX } from '../config';
import { z } from 'zod/mini';

/** Why a call failed. `network`: no answer. `http`: the server refused. `response`: bad reply. */
export type ApiErrorKind = 'network' | 'http' | 'response';

/** 403 codes that are not a refused link. */
const NOT_ACCESS_DENIED = new Set([PIN_REQUIRED_CODE, DEMO_REFUSED_CODE, ACCOUNT_REQUIRED_CODE]);

/**
 * Typed API error. The message is fixed text built from the status and code only: it never holds
 * the token, the request body, or server text.
 */
export class ApiError extends Error {
  /** Seconds from a `Retry-After` header, or null. */
  readonly retryAfterSeconds: number | null;

  constructor(
    readonly kind: ApiErrorKind,
    /** HTTP status, or 0 when there was no answer. */
    readonly status: number,
    /** Error code from the server body (for example `unauthorized`), or a client code. */
    readonly code: string,
    retryAfterSeconds?: number | null,
  ) {
    super(`API error ${status} ${code}`);
    this.name = 'ApiError';
    this.retryAfterSeconds = retryAfterSeconds ?? null;
  }

  /** True for this status with this error code. */
  is(status: number, code: string): boolean {
    return this.status === status && this.code === code;
  }

  /** The link or token is not accepted: 401, 403 (but not a PIN, demo or account 403), or 404. */
  get isAccessDenied(): boolean {
    if (this.status === 403) return !NOT_ACCESS_DENIED.has(this.code);
    return this.status === 401 || this.status === 404;
  }
  /** The group has a PIN and this device holds no valid grant for it (D03). */
  get isPinRequired(): boolean {
    return this.is(403, PIN_REQUIRED_CODE);
  }
  /** The group was deleted (D27, O3). */
  get isGroupDeleted(): boolean {
    return this.is(410, GROUP_DELETED_CODE);
  }
  /** The public demo group refuses this call (D36). */
  get isDemoRefused(): boolean {
    return this.is(403, DEMO_REFUSED_CODE);
  }
  /** The push writes as a member linked to an account this device is not signed in to (D52). */
  get isAccountRequired(): boolean {
    return this.is(403, ACCOUNT_REQUIRED_CODE);
  }
  /** The PIN that was sent is not the group PIN. */
  get isPinIncorrect(): boolean {
    return this.is(403, PIN_INCORRECT_CODE);
  }
}

/** What API errors mean to a caller: rows of a test and its meaning, checked in order. */
export type ErrorTable<K> = readonly (readonly [(error: ApiError) => boolean, K])[];

/** The meaning of the first row whose test holds for `error`, or `fallback`. */
export function classifyError<K>(error: ApiError, table: ErrorTable<K>, fallback: K): K {
  return table.find(([test]) => test(error))?.[1] ?? fallback;
}

/** Throws the `response` error: the reply is not what the route promises. */
export function invalidResponse(status: number): never {
  throw new ApiError('response', status, 'invalid_response');
}

/**
 * What a group call sends to prove access: the group token, with the PIN grant of this device
 * when the group has a PIN. A plain string is a token alone. A `groups` row fits as it is.
 */
export type GroupAuth = string | { token: string; grant?: string | null };

/** The credentials of a stored group (a `groups` row): its token, with its PIN grant if any. */
export function groupAuth(group: { token: string; grant?: string | null }): {
  token: string;
  grant: string | null;
} {
  return { token: group.token, grant: group.grant ?? null };
}

/** Account session of this device (D52), sent on every call while it is set. Secret. */
let accountSession: string | null = null;

/** Sets or clears the account session that every call sends. Only `features/account` calls it. */
export function setAccountSession(session: string | null): void {
  accountSession = session;
}

/**
 * Most time one API call may take, its body included. A call with no answer by then fails as a
 * `network` error, so a hung request never holds the sync lock (`group/constants` builds on it).
 */
export const API_TIMEOUT_MS = 30_000;

/** Most time for a call that sends or reads a whole file (a photo, a receipt to scan). */
export const API_FILE_TIMEOUT_MS = 5 * 60_000;

/** Options of one call. `auth: null` is a public call that sends no account session either. */
export interface CallInit extends Omit<RequestInit, 'headers'> {
  auth?: GroupAuth | null;
  headers?: Record<string, string>;
  /** Throw an `AbortError` from `fetch` as it is, not as a network error. */
  passAbort?: boolean;
  /** `API_TIMEOUT_MS` unless set; null for a stream, which watches itself. */
  timeoutMs?: number | null;
}

/** The `name` of a thrown value, as DOM errors and aborts carry it (any realm). */
const nameOf = (error: unknown) => (isRecord(error) ? error.name : undefined);

/**
 * The signal of one call: the caller's signal, and a timer that aborts with a `TimeoutError`
 * after `timeoutMs`. The timer also covers reading the body, so it is not cleared.
 */
function callSignal(signal: AbortSignal | null | undefined, timeoutMs: number | null) {
  if (timeoutMs === null) return { signal: signal ?? undefined, timedOut: () => false };
  const controller = new AbortController();
  let timedOut = false;
  setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('The API call timed out', 'TimeoutError'));
  }, timeoutMs);
  if (signal?.aborted) controller.abort(signal.reason);
  else signal?.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
  return { signal: controller.signal, timedOut: () => timedOut };
}

/**
 * One `fetch` to the API. Adds `Authorization: Bearer`, `X-Pin-Grant` and `X-Account-Session`
 * (D52) as they apply. No answer, or none within the timeout, throws a `network` error. Never
 * logs the token.
 */
export async function apiFetch(path: string, init: CallInit = {}): Promise<Response> {
  const { auth, headers = {}, passAbort = false, timeoutMs = API_TIMEOUT_MS, ...rest } = init;
  const { signal, timedOut } = callSignal(rest.signal, timeoutMs);
  const all: Record<string, string> = { ...headers };
  if (typeof auth === 'string') all.Authorization = `Bearer ${auth}`;
  else if (auth) {
    all.Authorization = `Bearer ${auth.token}`;
    if (typeof auth.grant === 'string') all[PIN_GRANT_HEADER] = auth.grant;
  }
  if (auth !== null && accountSession !== null) all[ACCOUNT_SESSION_HEADER] = accountSession;
  try {
    return await fetch(`${API_BASE_URL}${API_PREFIX}${path}`, {
      ...rest,
      headers: all,
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (passAbort && nameOf(error) === 'AbortError' && !timedOut()) throw error;
    throw new ApiError('network', 0, 'network');
  }
}

/** The JSON body of a response, or undefined when it has none. A body cut by the timeout throws. */
export async function readJson(response: Response): Promise<unknown> {
  try {
    const json: unknown = await response.json();
    return json;
  } catch (error) {
    if (nameOf(error) === 'TimeoutError') throw new ApiError('network', 0, 'network');
    return undefined;
  }
}

/** The error code of a JSON error body, or `unknown`. Only a short lower-case code is kept. */
function errorCode(body: unknown): string {
  const code = isRecord(body) && isRecord(body.error) ? body.error.code : undefined;
  return typeof code === 'string' && /^[a-z_]{1,64}$/.test(code) ? code : 'unknown';
}

/** The `http` error of a refused call, with the body's code and the `Retry-After` seconds. */
export async function refusal(response: Response, body?: unknown): Promise<ApiError> {
  const json = body === undefined ? await readJson(response) : body;
  const retry = response.headers.get('Retry-After')?.trim() ?? '';
  const seconds = /^\d{1,6}$/.test(retry) ? Number(retry) : null;
  return new ApiError('http', response.status, errorCode(json), seconds);
}

/** A schema-like parser: zod schemas fit with `(json) => Schema.safeParse(json).data`. */
type Parse<T> = (json: unknown) => T | null | undefined;

/** Options of a JSON call. */
interface JsonInit {
  method?: 'GET' | 'POST';
  auth?: GroupAuth;
  body?: unknown;
  signal?: AbortSignal | undefined;
}

/** One JSON request: the status with the body. Throws only for no answer. */
async function send(path: string, init: JsonInit = {}) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  // Group data never goes into the HTTP cache (02 Architecture 7.5).
  const response = await apiFetch(path, {
    method: init.method ?? 'GET',
    headers,
    cache: 'no-store',
    ...(init.auth === undefined ? {} : { auth: init.auth }),
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    ...(init.signal ? { signal: init.signal } : {}),
  });
  return { response, json: await readJson(response) };
}

/** One JSON call: the parsed reply, or an `ApiError` for a refusal or a reply of another shape. */
export async function call<T>(path: string, parse: Parse<T>, init: JsonInit = {}): Promise<T> {
  const { response, json } = await send(path, init);
  if (!response.ok) throw await refusal(response, json);
  return parse(json) ?? invalidResponse(response.status);
}

/** `/groups/{id}` and its sub-routes. */
export function groupPath(groupId: string, ...rest: string[]): string {
  return ['/groups', ...[groupId, ...rest].map(encodeURIComponent)].join('/');
}

/** Group metadata from `GET /v1/groups/{id}`. */
interface GroupInfo {
  id: string;
  name: string;
  base_currency: string;
  time_zone: string;
  head_seq: number;
  /** True when the group has a PIN. */
  pin_set: boolean;
  /** UTC date `YYYY-MM-DD` when the inactive group will be deleted (O3), or null. */
  deletion_planned_on: string | null;
  /** The reset facts of the public demo group (D36), or null for any other group. */
  demo: DemoInfo | null;
  /** Linked members, the member this device's account acts as, and the admins (D52). */
  links: MemberLinksResponse;
}

const NO_LINKS: MemberLinksResponse = { member_links: [], acting_member_id: null, admins: [] };

/** Reads `GET /v1/groups/{id}` leniently: optional fields of an older server get defaults. */
function groupInfo(json: unknown): GroupInfo | null {
  const g = isRecord(json) ? json : {};
  const { id, name, base_currency, time_zone, head_seq, deletion_planned_on: planned } = g;
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    typeof base_currency !== 'string' ||
    typeof time_zone !== 'string' ||
    typeof head_seq !== 'number'
  ) {
    return null;
  }
  return {
    id,
    name,
    base_currency,
    time_zone,
    head_seq,
    pin_set: g.pin_set === true,
    deletion_planned_on:
      typeof planned === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(planned) ? planned : null,
    demo: z.catch(z.nullable(DemoInfo), null).parse(g.demo ?? null),
    links: z.catch(MemberLinksResponse, NO_LINKS).parse({
      member_links: g.member_links ?? [],
      acting_member_id: g.acting_member_id ?? null,
      admins: g.admins ?? [],
    }),
  };
}

/** Reads one group's metadata. 401 for a wrong or revoked token. */
export function getGroup(groupId: string, auth: GroupAuth, signal?: AbortSignal) {
  return call(groupPath(groupId), groupInfo, { auth, signal });
}

/** One page of the group log. */
export interface PullPage {
  events: StoredEvent[];
  next: number;
  hasMore: boolean;
}

/** Reads events after a cursor: `GET /v1/groups/{id}/events?after=&limit=`. */
export async function pullEvents(
  groupId: string,
  auth: GroupAuth,
  params: { after?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PullPage> {
  const query = new URLSearchParams({ after: String(params.after ?? 0) });
  if (params.limit !== undefined) query.set('limit', String(params.limit));
  const page = await call(
    `${groupPath(groupId, 'events')}?${query}`,
    (json) => PullResponse.safeParse(json).data,
    { auth, signal },
  );
  return { events: page.events, next: page.next, hasMore: page.has_more };
}

/** What the server says about one stored event. */
interface ServerFacts {
  seq: number;
  entityVersion: number;
  serverTs: string;
}

/** What the app needs from a create reply. A token in the reply, if any, is ignored. */
export interface CreateGroupResult {
  groupId: string;
  headSeq: number;
  /** Sequence number per event ID, from the push results. */
  seqById: Map<string, number>;
  /** Server facts per event ID, from the push results. */
  serverById: Map<string, ServerFacts>;
}

/**
 * The one place that shapes the create request. The client makes the token (D01) and sends it
 * as the Bearer token; the body holds the events only. A retry with the same group ID, token
 * and events is safe.
 */
export function buildCreateGroupRequest(token: string, events: readonly ClientEvent[]) {
  return { token, body: { events } };
}

/** `POST /v1/groups`. */
export async function createGroup(
  token: string,
  events: readonly ClientEvent[],
  signal?: AbortSignal,
): Promise<CreateGroupResult> {
  const request = buildCreateGroupRequest(token, events);
  const reply = await call(
    '/groups',
    (json) =>
      isRecord(json) && typeof json.group_id === 'string'
        ? { groupId: json.group_id, headSeq: json.head_seq, results: json.results }
        : null,
    { method: 'POST', auth: request.token, body: request.body, signal },
  );
  const seqById = new Map<string, number>();
  const serverById = new Map<string, ServerFacts>();
  const results: unknown[] = Array.isArray(reply.results) ? reply.results : [];
  for (const r of results) {
    if (!isRecord(r) || typeof r.id !== 'string' || typeof r.seq !== 'number') continue;
    seqById.set(r.id, r.seq);
    if (typeof r.entity_version === 'number' && typeof r.server_ts === 'string') {
      serverById.set(r.id, { seq: r.seq, entityVersion: r.entity_version, serverTs: r.server_ts });
    }
  }
  const headSeq = typeof reply.headSeq === 'number' ? reply.headSeq : events.length;
  return { groupId: reply.groupId, headSeq, seqById, serverById };
}

/**
 * Reply to a push. `accepted` (200): every new event is stored. `rejected` (422
 * `events_rejected`): nothing new is stored; each result says why. Results are in push order.
 */
export interface PushOutcome {
  kind: 'accepted' | 'rejected';
  results: PushResult[];
  headSeq: number;
}

/**
 * `POST /v1/groups/{id}/events`: push up to `MAX_PUSH_EVENTS` client events, atomic and
 * idempotent by event ID (D06). Any other non-2xx answer throws `ApiError`.
 */
export async function pushEvents(
  groupId: string,
  auth: GroupAuth,
  events: readonly ClientEvent[],
  signal?: AbortSignal,
): Promise<PushOutcome> {
  const path = groupPath(groupId, 'events');
  const { response, json } = await send(path, { method: 'POST', auth, body: { events }, signal });
  const error = response.ok ? null : await refusal(response, json);
  const rejected = error?.is(422, EVENTS_REJECTED_CODE) === true;
  if (error !== null && !rejected) throw error;
  const reply = (rejected ? PushRejectedResponse : PushResponse).safeParse(json).data;
  if (reply === undefined) invalidResponse(response.status);
  return {
    kind: rejected ? 'rejected' : 'accepted',
    results: reply.results,
    headSeq: reply.head_seq,
  };
}

/** A reply schema: zod schemas fit. */
interface Schema<T> {
  safeParse(json: unknown): { data?: T };
}

/** A route table: the path of each route, and the schema of its reply. */
type Routes<Replies, Path> = { [R in keyof Replies]: readonly [Path, Schema<Replies[R]>] };

/** One JSON call of a route in `table`: the parsed reply. */
function callRoute<Replies, Path, R extends keyof Replies>(
  table: Routes<Replies, Path>,
  route: R,
  path: (route: Path) => string,
  init: JsonInit,
): Promise<Replies[R]> {
  const [at, schema] = table[route];
  return call(path(at), (json) => schema.safeParse(json).data, init);
}

/**
 * The POST routes of a group the web calls, by name: the path under `/groups/{id}` and the reply
 * schema. `unlock` sends the PIN with a grant this device made (403 `pin_incorrect`, 429 after
 * too many); `setPin` sets or changes the PIN; `rotateLink` replaces the group token with one made
 * here (D26). The server never sends a secret back. `delete` (D27) answers 422
 * `confirmation_mismatch` for a wrong name and 410 `group_deleted` when another device was first.
 * `keep` (O3) is "Keep group".
 */
const GROUP_POSTS = {
  unlock: [['unlock'], GroupSecurityResponse],
  setPin: [['pin'], GroupSecurityResponse],
  removePin: [['pin', 'remove'], GroupSecurityResponse],
  rotateLink: [['link'], GroupSecurityResponse],
  delete: [['delete'], DeleteGroupResponse],
  keep: [['keep'], KeepGroupResponse],
} as const;

/** The reply of each route of a table. */
type Replies<T> = { [R in keyof T]: T[R] extends readonly [unknown, Schema<infer X>] ? X : never };

/** `POST /v1/groups/{id}/{route}` with a JSON body. */
export function postToGroup<R extends keyof typeof GROUP_POSTS>(
  route: R,
  groupId: string,
  auth: GroupAuth,
  body: Record<string, unknown> = {},
): Promise<Replies<typeof GROUP_POSTS>[R]> {
  const path = (rest: readonly string[]) => groupPath(groupId, ...rest);
  return callRoute(GROUP_POSTS, route, path, { method: 'POST', auth, body });
}

/**
 * The public GET routes, by name: no group token. `instance`: who may create a group. `demo`: the
 * link of the public demo group (D36), 404 when the server has none. (`api/scan` has the scan
 * status.)
 */
const PUBLIC_GETS = {
  instance: ['/instance', InstanceResponse],
  demo: ['/demo', DemoResponse],
} as const;

/** `GET /v1/{route}` of a public route. */
export function getPublic<R extends keyof typeof PUBLIC_GETS>(
  route: R,
  signal?: AbortSignal,
): Promise<Replies<typeof PUBLIC_GETS>[R]> {
  return callRoute(PUBLIC_GETS, route, (path: string) => path, { signal });
}

/**
 * Provider rates for a date range, as the rate cache stores them: `days[date][quote]` is `quote`
 * units for 1 `base` unit, the decimal string as published (D12). A day without publication has
 * no key.
 */
export interface RatesRange {
  base: string;
  days: Record<string, Record<string, string>>;
}

/** Reads provider rates for `from` to `to` (both included, `YYYY-MM-DD`). */
export type FetchRates = (
  range: { from: string; to: string },
  signal?: AbortSignal,
) => Promise<RatesRange>;

/**
 * `GET /v1/rates?from=&to=`: public provider rates from the server's cache (06 Privacy). It sends
 * no group token, no account session, and no group or device information. The range must respect
 * `MAX_RATES_RANGE_DAYS`. Any refusal is `rates_unavailable`.
 */
export const fetchRates: FetchRates = async (range, signal) => {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  // No `no-store`: the browser may keep a reply for its `max-age` (public data).
  const response = await apiFetch(`/rates?${query}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    auth: null,
    ...(signal ? { signal } : {}),
  });
  const json = await readJson(response);
  if (!response.ok) throw new ApiError('http', response.status, 'rates_unavailable');
  const reply = RatesResponse.safeParse(json).data ?? invalidResponse(response.status);
  return { base: reply.base, days: reply.rates };
};
