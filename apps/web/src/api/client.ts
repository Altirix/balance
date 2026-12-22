import { isRecord } from '@balance/core';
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

/** 403 codes that are not a refused link. */
const NOT_ACCESS_DENIED = new Set([PIN_REQUIRED_CODE, DEMO_REFUSED_CODE, ACCOUNT_REQUIRED_CODE]);

/**
 * `network`: no answer. `http`: the server refused. `response`: a bad reply. The message is built
 * from the status and code only: it never holds the token, the request body, or server text.
 */
export class ApiError extends Error {
  readonly retryAfterSeconds: number | null;

  constructor(
    readonly kind: 'network' | 'http' | 'response',
    /** 0 when there was no answer. */
    readonly status: number,
    readonly code: string,
    retryAfterSeconds?: number | null,
  ) {
    super(`API error ${status} ${code}`);
    this.name = 'ApiError';
    this.retryAfterSeconds = retryAfterSeconds ?? null;
  }

  is(status: number, code: string): boolean {
    return this.status === status && this.code === code;
  }

  /** The link or token is not accepted: 401, 403 (but not a PIN, demo or account 403), or 404. */
  get isAccessDenied(): boolean {
    if (this.status === 403) return !NOT_ACCESS_DENIED.has(this.code);
    return this.status === 401 || this.status === 404;
  }
  /** D03 */
  get isPinRequired(): boolean {
    return this.is(403, PIN_REQUIRED_CODE);
  }
  /** D27, O3 */
  get isGroupDeleted(): boolean {
    return this.is(410, GROUP_DELETED_CODE);
  }
  /** D52 */
  get isAccountRequired(): boolean {
    return this.is(403, ACCOUNT_REQUIRED_CODE);
  }
  get isPinIncorrect(): boolean {
    return this.is(403, PIN_INCORRECT_CODE);
  }
}

/** What API errors mean to a caller: rows of a test and its meaning, checked in order. */
export type ErrorTable<K> = readonly (readonly [(error: ApiError) => boolean, K])[];

export function classifyError<K>(error: ApiError, table: ErrorTable<K>, fallback: K): K {
  return table.find(([test]) => test(error))?.[1] ?? fallback;
}

/** The reply is not what the route promises. */
export function invalidResponse(status: number): never {
  throw new ApiError('response', status, 'invalid_response');
}

/** The group token, with the PIN grant of this device when the group has a PIN. */
export type GroupAuth = string | { token: string; grant?: string | null };

export function groupAuth(group: { token: string; grant?: string | null }): {
  token: string;
  grant: string | null;
} {
  return { token: group.token, grant: group.grant ?? null };
}

/** Account session of this device (D52), sent on every call while it is set. Secret. */
let accountSession: string | null = null;

export function setAccountSession(session: string | null): void {
  accountSession = session;
}

/** A hung request never holds the sync lock longer (`group/security` builds on it). */
export const API_TIMEOUT_MS = 30_000;
/** For a call that sends or reads a whole file (a photo, a receipt to scan). */
export const API_FILE_TIMEOUT_MS = 5 * 60_000;

/**
 * `auth: null` is a public call that sends no account session either. `passAbort` rethrows the
 * caller's abort as it is. `timeoutMs: null` for a stream, which watches itself.
 */
export interface CallInit extends Omit<RequestInit, 'headers'> {
  auth?: GroupAuth | null;
  headers?: Record<string, string>;
  passAbort?: boolean;
  timeoutMs?: number | null;
}

const nameOf = (error: unknown) => (isRecord(error) ? error.name : undefined);

/** The caller's signal and a timeout. The timer also covers reading the body, so it stays. */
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

/** One `fetch` with the credential headers. No answer in time throws a `network` error. */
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

/** The JSON body, or undefined when it has none. A body cut by the timeout throws. */
async function readJson(response: Response): Promise<unknown> {
  try {
    const json: unknown = await response.json();
    return json;
  } catch (error) {
    if (nameOf(error) === 'TimeoutError') throw new ApiError('network', 0, 'network');
    return undefined;
  }
}

/** The `http` error of a refused call: only a short lower-case body code is kept. */
export async function refusal(response: Response, body?: unknown): Promise<ApiError> {
  const json = body === undefined ? await readJson(response) : body;
  const raw = isRecord(json) && isRecord(json.error) ? json.error.code : undefined;
  const code = typeof raw === 'string' && /^[a-z_]{1,64}$/.test(raw) ? raw : 'unknown';
  const retry = response.headers.get('Retry-After')?.trim() ?? '';
  const seconds = /^\d{1,6}$/.test(retry) ? Number(retry) : null;
  return new ApiError('http', response.status, code, seconds);
}

/** A schema-like parser: zod schemas fit with `(json) => Schema.safeParse(json).data`. */
type Parse<T> = (json: unknown) => T | null | undefined;

/**
 * A JSON call. `body` is sent as JSON, `raw` as it is (with its `Content-Type` in `headers`).
 * Group data never goes into the HTTP cache (02 Architecture 7.5): `cache` is `no-store` unless
 * set. `ok` says which statuses succeed (2xx by default).
 */
interface JsonInit {
  method?: 'GET' | 'POST' | 'PUT';
  auth?: GroupAuth | null;
  body?: unknown;
  raw?: BodyInit;
  headers?: Record<string, string>;
  signal?: AbortSignal | undefined;
  cache?: RequestCache;
  timeoutMs?: number;
  passAbort?: boolean;
  ok?: (status: number) => boolean;
}

/** One JSON request: the status with the body. Throws only for no answer. */
async function send(path: string, init: Omit<JsonInit, 'ok'> = {}) {
  const { body, raw, signal, ...rest } = init;
  const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await apiFetch(path, {
    method: 'GET',
    cache: 'no-store',
    ...rest,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(raw === undefined ? {} : { body: raw }),
    ...(signal ? { signal } : {}),
  });
  return { response, json: await readJson(response) };
}

/** The parsed reply, or an `ApiError` for a refusal or a reply of another shape. */
export async function call<T>(path: string, parse: Parse<T>, init: JsonInit = {}): Promise<T> {
  const { ok, ...rest } = init;
  const { response, json } = await send(path, rest);
  if (!(ok?.(response.status) ?? response.ok)) throw await refusal(response, json);
  return parse(json) ?? invalidResponse(response.status);
}

/** `/groups/{id}` and its sub-routes. */
export function groupPath(groupId: string, ...rest: string[]): string {
  return ['/groups', ...[groupId, ...rest].map(encodeURIComponent)].join('/');
}

const NO_LINKS: MemberLinksResponse = { member_links: [], acting_member_id: null, admins: [] };

/** `GET /v1/groups/{id}`, read leniently: optional fields of an older server get defaults. */
const GroupInfo = z.pipe(
  z.object({
    id: z.string(),
    name: z.string(),
    base_currency: z.string(),
    time_zone: z.string(),
    head_seq: z.number(),
    pin_set: z.catch(z.boolean(), false),
    /** UTC date when the inactive group will be deleted (O3). */
    deletion_planned_on: z.catch(
      z.nullable(z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/))),
      null,
    ),
    demo: z.catch(z.nullable(DemoInfo), null),
    member_links: z.optional(z.unknown()),
    acting_member_id: z.optional(z.unknown()),
    admins: z.optional(z.unknown()),
  }),
  // Linked members, the member this device's account acts as, and the admins (D52).
  z.transform(({ member_links, acting_member_id, admins, ...info }) => ({
    ...info,
    links: z.catch(MemberLinksResponse, NO_LINKS).parse({
      member_links: member_links ?? [],
      acting_member_id: acting_member_id ?? null,
      admins: admins ?? [],
    }),
  })),
);

export function getGroup(groupId: string, auth: GroupAuth, signal?: AbortSignal) {
  return call(groupPath(groupId), (json) => GroupInfo.safeParse(json).data, { auth, signal });
}

export interface PullPage {
  events: StoredEvent[];
  next: number;
  hasMore: boolean;
}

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

interface ServerFacts {
  seq: number;
  entityVersion: number;
  serverTs: string;
}

/** Seq and server facts per event ID. A token in the reply, if any, is ignored. */
export interface CreateGroupResult {
  groupId: string;
  seqById: Map<string, number>;
  serverById: Map<string, ServerFacts>;
}

/**
 * `POST /v1/groups`. The client makes the token (D01) and sends it as the Bearer token; the body
 * holds the events only. A retry with the same group ID, token and events is safe.
 */
export async function createGroup(
  token: string,
  events: readonly ClientEvent[],
  signal?: AbortSignal,
): Promise<CreateGroupResult> {
  const reply = await call(
    '/groups',
    (json) =>
      isRecord(json) && typeof json.group_id === 'string'
        ? { groupId: json.group_id, results: json.results }
        : null,
    { method: 'POST', auth: token, body: { events }, signal },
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
  return { groupId: reply.groupId, seqById, serverById };
}

/**
 * `accepted` (200): every new event is stored. `rejected` (422 `events_rejected`): nothing new is
 * stored; each result, in push order, says why.
 */
export interface PushOutcome {
  kind: 'accepted' | 'rejected';
  results: PushResult[];
  headSeq: number;
}

/** `POST /v1/groups/{id}/events`: atomic and idempotent by event ID (D06). */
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

interface Schema<T> {
  safeParse(json: unknown): { data?: T };
}

/** A route table: the path of each route, and the schema of its reply. */
type Routes<Replies, Path> = { [R in keyof Replies]: readonly [Path, Schema<Replies[R]>] };
type Replies<T> = { [R in keyof T]: T[R] extends readonly [unknown, Schema<infer X>] ? X : never };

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
 * The POST routes under `/groups/{id}`. A new token or grant is made on this device and never sent
 * back (D26, D03). `delete` (D27) answers 422 `confirmation_mismatch` for a wrong name and 410
 * when another device was first. `keep` (O3) is "Keep group".
 */
const GROUP_POSTS = {
  unlock: [['unlock'], GroupSecurityResponse],
  setPin: [['pin'], GroupSecurityResponse],
  removePin: [['pin', 'remove'], GroupSecurityResponse],
  rotateLink: [['link'], GroupSecurityResponse],
  delete: [['delete'], DeleteGroupResponse],
  keep: [['keep'], KeepGroupResponse],
} as const;

export function postToGroup<R extends keyof typeof GROUP_POSTS>(
  route: R,
  groupId: string,
  auth: GroupAuth,
  body: Record<string, unknown> = {},
): Promise<Replies<typeof GROUP_POSTS>[R]> {
  const path = (rest: readonly string[]) => groupPath(groupId, ...rest);
  return callRoute(GROUP_POSTS, route, path, { method: 'POST', auth, body });
}

/** Public GET routes: no group token. `demo` (D36) is 404 when the server has none. */
const PUBLIC_GETS = {
  instance: ['/instance', InstanceResponse],
  demo: ['/demo', DemoResponse],
} as const;

export function getPublic<R extends keyof typeof PUBLIC_GETS>(
  route: R,
  signal?: AbortSignal,
): Promise<Replies<typeof PUBLIC_GETS>[R]> {
  return callRoute(PUBLIC_GETS, route, (path: string) => path, { signal });
}

/** `days[date][quote]` is `quote` units for 1 `base` unit, as published (D12). */
export interface RatesRange {
  base: string;
  days: Record<string, Record<string, string>>;
}

/** Rates for `from` to `to`, both included. */
export type FetchRates = (
  range: { from: string; to: string },
  signal?: AbortSignal,
) => Promise<RatesRange>;

/**
 * `GET /v1/rates`: public provider rates (06 Privacy). No group token, account session, group or
 * device information. Any refusal is `rates_unavailable`.
 */
export const fetchRates: FetchRates = async (range, signal) => {
  const query = new URLSearchParams({ from: range.from, to: range.to });
  // Public data: the browser may keep a reply for its `max-age`.
  const reply = await call(`/rates?${query}`, (json) => RatesResponse.safeParse(json).data, {
    auth: null,
    cache: 'default',
    signal,
  }).catch((error: unknown) => {
    const http = error instanceof ApiError && error.kind === 'http';
    throw http ? new ApiError('http', error.status, 'rates_unavailable') : error;
  });
  return { base: reply.base, days: reply.rates };
};
