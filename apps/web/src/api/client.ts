import {
  EVENTS_REJECTED_CODE,
  PullResponse,
  PushRejectedResponse,
  PushResponse,
  type ClientEvent,
  type PushResult,
  type StoredEvent,
} from '@balance/schema';
import { API_BASE_URL, API_PREFIX } from '../config';

/** Why a call failed. `network`: no answer. `http`: the server refused. `response`: bad reply. */
export type ApiErrorKind = 'network' | 'http' | 'response';

/**
 * Typed API error. The message is fixed text built from the status and code only.
 * It never holds the token, the request body, or server text.
 */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  /** HTTP status, or 0 when there was no answer. */
  readonly status: number;
  /** Error code from the server body (for example `unauthorized`), or a client code. */
  readonly code: string;

  constructor(kind: ApiErrorKind, status: number, code: string) {
    super(`API error ${status} ${code}`);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.code = code;
  }

  /** The link or token is not accepted: 401, 403, or 404. */
  get isAccessDenied(): boolean {
    return this.status === 401 || this.status === 403 || this.status === 404;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  /** Group token, sent as `Authorization: Bearer`. */
  token?: string;
  body?: unknown;
  signal?: AbortSignal;
}

function errorCode(body: unknown): string {
  if (typeof body === 'object' && body !== null && 'error' in body) {
    const inner = (body as { error: unknown }).error;
    if (typeof inner === 'object' && inner !== null && 'code' in inner) {
      const code = (inner as { code: unknown }).code;
      if (typeof code === 'string' && /^[a-z_]{1,64}$/.test(code)) return code;
    }
  }
  return 'unknown';
}

/** One JSON request. No retries: callers decide. Never logs the token. */
async function request(path: string, options: RequestOptions = {}): Promise<unknown> {
  const { status, ok, json } = await send(path, options);
  if (!ok) throw new ApiError('http', status, errorCode(json));
  if (json === undefined) throw new ApiError('response', status, 'invalid_response');
  return json;
}

/** One JSON request that returns the status with the body. Throws only for no answer. */
async function send(
  path: string,
  options: RequestOptions = {},
): Promise<{ status: number; ok: boolean; json: unknown }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`;
  const init: RequestInit = { method: options.method ?? 'GET', headers };
  if (options.signal) init.signal = options.signal;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${API_PREFIX}${path}`, init);
  } catch {
    throw new ApiError('network', 0, 'network');
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    json = undefined;
  }
  return { status: response.status, ok: response.ok, json };
}

/** Group metadata from `GET /v1/groups/{id}`. */
export interface GroupInfo {
  id: string;
  name: string;
  base_currency: string;
  time_zone: string;
  head_seq: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read one group's metadata. 401 for a wrong or revoked token. */
export async function getGroup(
  groupId: string,
  token: string,
  signal?: AbortSignal,
): Promise<GroupInfo> {
  const json = await request(`/groups/${encodeURIComponent(groupId)}`, {
    token,
    ...(signal ? { signal } : {}),
  });
  if (
    !isRecord(json) ||
    typeof json.id !== 'string' ||
    typeof json.name !== 'string' ||
    typeof json.base_currency !== 'string' ||
    typeof json.time_zone !== 'string' ||
    typeof json.head_seq !== 'number'
  ) {
    throw new ApiError('response', 200, 'invalid_response');
  }
  return {
    id: json.id,
    name: json.name,
    base_currency: json.base_currency,
    time_zone: json.time_zone,
    head_seq: json.head_seq,
  };
}

/** One page of the group log. */
export interface PullPage {
  events: StoredEvent[];
  next: number;
  hasMore: boolean;
}

/** Read events after a cursor. `GET /v1/groups/{id}/events?after=&limit=`. */
export async function pullEvents(
  groupId: string,
  token: string,
  params: { after?: number; limit?: number } = {},
  signal?: AbortSignal,
): Promise<PullPage> {
  const query = new URLSearchParams({
    after: String(params.after ?? 0),
    ...(params.limit === undefined ? {} : { limit: String(params.limit) }),
  });
  const json = await request(`/groups/${encodeURIComponent(groupId)}/events?${query}`, {
    token,
    ...(signal ? { signal } : {}),
  });
  const parsed = PullResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', 200, 'invalid_response');
  return { events: parsed.data.events, next: parsed.data.next, hasMore: parsed.data.has_more };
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

/** What the server says about one stored event. */
export interface ServerFacts {
  seq: number;
  entityVersion: number;
  serverTs: string;
}

/**
 * The one place that shapes the create request. The client makes the token (D01) and sends it
 * as the Bearer token; the body holds the events only. A retry with the same group ID, token
 * and events is safe.
 */
export function buildCreateGroupRequest(
  token: string,
  events: readonly ClientEvent[],
): { token: string; body: unknown } {
  return { token, body: { events } };
}

/** `POST /v1/groups`. */
export async function createGroup(
  token: string,
  events: readonly ClientEvent[],
  signal?: AbortSignal,
): Promise<CreateGroupResult> {
  const { token: bearer, body } = buildCreateGroupRequest(token, events);
  const json = await request('/groups', {
    method: 'POST',
    token: bearer,
    body,
    ...(signal ? { signal } : {}),
  });
  if (!isRecord(json) || typeof json.group_id !== 'string') {
    throw new ApiError('response', 201, 'invalid_response');
  }
  const seqById = new Map<string, number>();
  const serverById = new Map<string, ServerFacts>();
  if (Array.isArray(json.results)) {
    for (const r of json.results) {
      if (!isRecord(r) || typeof r.id !== 'string' || typeof r.seq !== 'number') continue;
      seqById.set(r.id, r.seq);
      if (typeof r.entity_version === 'number' && typeof r.server_ts === 'string') {
        serverById.set(r.id, {
          seq: r.seq,
          entityVersion: r.entity_version,
          serverTs: r.server_ts,
        });
      }
    }
  }
  return {
    groupId: json.group_id,
    headSeq: typeof json.head_seq === 'number' ? json.head_seq : events.length,
    seqById,
    serverById,
  };
}

/**
 * Reply to a push. `accepted` (200): every new event is stored. `rejected` (422
 * `events_rejected`): nothing new is stored; each result says why. Results are in push order.
 */
export type PushOutcome =
  | { kind: 'accepted'; results: PushResult[]; headSeq: number }
  | { kind: 'rejected'; results: PushResult[]; headSeq: number };

/**
 * `POST /v1/groups/{id}/events`: push up to `MAX_PUSH_EVENTS` client events, atomic and
 * idempotent by event ID (D06). Any other non-2xx answer throws `ApiError`.
 */
export async function pushEvents(
  groupId: string,
  token: string,
  events: readonly ClientEvent[],
  signal?: AbortSignal,
): Promise<PushOutcome> {
  const { status, ok, json } = await send(`/groups/${encodeURIComponent(groupId)}/events`, {
    method: 'POST',
    token,
    body: { events },
    ...(signal ? { signal } : {}),
  });
  if (ok) {
    const parsed = PushResponse.safeParse(json);
    if (!parsed.success) throw new ApiError('response', status, 'invalid_response');
    return { kind: 'accepted', results: parsed.data.results, headSeq: parsed.data.head_seq };
  }
  if (status === 422 && errorCode(json) === EVENTS_REJECTED_CODE) {
    const parsed = PushRejectedResponse.safeParse(json);
    if (!parsed.success) throw new ApiError('response', status, 'invalid_response');
    return { kind: 'rejected', results: parsed.data.results, headSeq: parsed.data.head_seq };
  }
  throw new ApiError('http', status, errorCode(json));
}
