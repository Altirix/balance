import {
  ACCOUNT_REQUIRED_CODE,
  ACCOUNT_SESSION_HEADER,
  DEMO_REFUSED_CODE,
  DemoInfo,
  EVENTS_REJECTED_CODE,
  GROUP_DELETED_CODE,
  GroupSecurityResponse,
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
  /** Seconds from a `Retry-After` header (429), or null. Read by the stream only. */
  readonly retryAfterSeconds: number | null;

  constructor(kind: ApiErrorKind, status: number, code: string, retryAfterSeconds?: number | null) {
    super(`API error ${status} ${code}`);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds ?? null;
  }

  /**
   * The link or token is not accepted: 401, 403, or 404. A 403 that asks for the group PIN is
   * not a refused link: the link is right and the device must enter the PIN (`isPinRequired`).
   */
  get isAccessDenied(): boolean {
    if (this.isPinRequired || this.isDemoRefused || this.isAccountRequired) return false;
    return this.status === 401 || this.status === 403 || this.status === 404;
  }

  /** The group has a PIN and this device holds no valid grant for it (D03). */
  get isPinRequired(): boolean {
    return this.status === 403 && this.code === PIN_REQUIRED_CODE;
  }

  /** The group was deleted (D27, O3): 410 `group_deleted` from any group call. */
  get isGroupDeleted(): boolean {
    return this.status === 410 && this.code === GROUP_DELETED_CODE;
  }

  /** The public demo group refuses this call (D36): an upload, a server scan, a PIN, a delete. */
  get isDemoRefused(): boolean {
    return this.status === 403 && this.code === DEMO_REFUSED_CODE;
  }

  /** The push writes as a member linked to an account, and this device is not signed in to it. */
  get isAccountRequired(): boolean {
    return this.status === 403 && this.code === ACCOUNT_REQUIRED_CODE;
  }

  /** The PIN that was sent is not the group PIN. */
  get isPinIncorrect(): boolean {
    return this.status === 403 && this.code === PIN_INCORRECT_CODE;
  }
}

/**
 * What a group call sends to prove access: the group token, and the PIN grant of this device
 * when the group has a PIN. A plain string is a token alone.
 */
export type GroupAuth = string | { token: string; grant?: string | null };

/** Account session of this device (D51), sent on every call while it is set. Secret. */
let accountSession: string | null = null;

/** Sets or clears the account session that every call sends. Only `features/account` calls it. */
export function setAccountSession(session: string | null): void {
  accountSession = session;
}

/**
 * Headers that prove access: `Authorization: Bearer`, with a grant `X-Pin-Grant`, and with an
 * account session `X-Account-Session` (D51).
 */
export function authHeaders(auth: GroupAuth): Record<string, string> {
  const { token, grant } = typeof auth === 'string' ? { token: auth, grant: null } : auth;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (typeof grant === 'string') headers[PIN_GRANT_HEADER] = grant;
  if (accountSession !== null) headers[ACCOUNT_SESSION_HEADER] = accountSession;
  return headers;
}

interface RequestOptions {
  method?: 'GET' | 'POST';
  /** Group token (and grant), sent as `Authorization: Bearer` (and `X-Pin-Grant`). */
  token?: GroupAuth;
  body?: unknown;
  signal?: AbortSignal;
}

/** The error code of a JSON error body, or `unknown`. Only a short lower-case code is kept. */
export function errorCode(body: unknown): string {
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
export async function send(
  path: string,
  options: RequestOptions = {},
): Promise<{ status: number; ok: boolean; json: unknown }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.token === undefined ? {} : authHeaders(options.token)),
  };
  if (accountSession !== null) headers[ACCOUNT_SESSION_HEADER] = accountSession;
  // Group data never goes into the HTTP cache (02 Architecture 7.5).
  const init: RequestInit = { method: options.method ?? 'GET', headers, cache: 'no-store' };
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
  /** True when the group has a PIN. */
  pin_set: boolean;
  /** UTC date `YYYY-MM-DD` when the inactive group will be deleted (O3), or null. */
  deletion_planned_on: string | null;
  /** The reset facts of the public demo group (D36), or null for any other group. */
  demo: DemoInfo | null;
  /** Members linked to an account, the member this device's account acts as, and the admins (D51). */
  links: MemberLinksResponse;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Read one group's metadata. 401 for a wrong or revoked token. */
export async function getGroup(
  groupId: string,
  token: GroupAuth,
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
    pin_set: json.pin_set === true,
    deletion_planned_on:
      typeof json.deletion_planned_on === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(json.deletion_planned_on)
        ? json.deletion_planned_on
        : null,
    demo: DemoInfo.nullable()
      .catch(null)
      .parse(json.demo ?? null),
    links: MemberLinksResponse.catch({
      member_links: [],
      acting_member_id: null,
      admins: [],
    }).parse({
      member_links: json.member_links ?? [],
      acting_member_id: json.acting_member_id ?? null,
      admins: json.admins ?? [],
    }),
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
  token: GroupAuth,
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
  token: GroupAuth,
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

/** Result of the PIN and link calls. The server never sends a secret back. */
export interface GroupSecurityResult {
  pinSet: boolean;
}

async function securityCall(
  path: string,
  auth: GroupAuth,
  body: unknown,
): Promise<GroupSecurityResult> {
  const json = await request(path, { method: 'POST', token: auth, body });
  const parsed = GroupSecurityResponse.safeParse(json);
  if (!parsed.success) throw new ApiError('response', 200, 'invalid_response');
  return { pinSet: parsed.data.pin_set };
}

/**
 * `POST /v1/groups/{id}/unlock`: send the PIN with a grant this device made. After a right PIN
 * the grant opens the group for this device. 403 `pin_incorrect` for a wrong PIN, 429 after too
 * many wrong ones.
 */
export function unlockGroup(
  groupId: string,
  token: string,
  input: { pin: string; grant: string; deviceId: string },
): Promise<GroupSecurityResult> {
  return securityCall(`/groups/${encodeURIComponent(groupId)}/unlock`, token, {
    pin: input.pin,
    grant: input.grant,
    device_id: input.deviceId,
  });
}

/** `POST /v1/groups/{id}/pin`: set or change the PIN. `grant` becomes this device's grant. */
export function setGroupPin(
  groupId: string,
  auth: GroupAuth,
  input: { currentPin: string | null; newPin: string; grant: string; deviceId: string },
): Promise<GroupSecurityResult> {
  return securityCall(`/groups/${encodeURIComponent(groupId)}/pin`, auth, {
    current_pin: input.currentPin,
    new_pin: input.newPin,
    grant: input.grant,
    device_id: input.deviceId,
  });
}

/** `POST /v1/groups/{id}/pin/remove`: remove the PIN. */
export function removeGroupPin(
  groupId: string,
  auth: GroupAuth,
  currentPin: string,
): Promise<GroupSecurityResult> {
  return securityCall(`/groups/${encodeURIComponent(groupId)}/pin/remove`, auth, {
    current_pin: currentPin,
  });
}

/**
 * `POST /v1/groups/{id}/link`: replace the group token with `token`, made on this device (D26).
 * `grant` becomes this device's grant when the group has a PIN.
 */
export function rotateGroupLink(
  groupId: string,
  auth: GroupAuth,
  input: { token: string; grant: string; deviceId: string },
): Promise<GroupSecurityResult> {
  return securityCall(`/groups/${encodeURIComponent(groupId)}/link`, auth, {
    token: input.token,
    grant: input.grant,
    device_id: input.deviceId,
  });
}
