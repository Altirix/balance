import {
  applyEvent,
  project,
  ProjectionError,
  stampEvent,
  type ProjectionState,
} from '@balance/core';
import {
  BATCH_TOO_LARGE_CODE,
  DATA_REJECTED_CODE,
  MAX_PULL_LIMIT,
  PushRequest,
  type ClientEvent,
  type PushErrorCode,
  type PushResult,
  type StoredEvent,
} from '@balance/schema';

/** What the fake network does with one request. */
export type NetAction =
  /** Normal answer. */
  | 'ok'
  /** No answer; the server never sees the request. */
  | 'offline'
  /** The server handles the request, then the answer is lost. */
  | 'lose'
  /** An HTTP error answer without handling the request. */
  | { status: number; code?: string };

const SERVER_FIELDS = new Set(['seq', 'entity_version', 'conflict', 'server_ts']);

function canonical(value: unknown, top = false): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([k, v]) => v !== undefined && !(top && SERVER_FIELDS.has(k)))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function failure(
  id: string,
  status: 'invalid' | 'id_reuse' | 'aborted',
  code: PushErrorCode,
): PushResult {
  return {
    id,
    status,
    seq: null,
    conflict: false,
    code,
    reason: `${code} (fake)`,
    entity_version: null,
    server_ts: null,
    clock_ahead: false,
  } as PushResult;
}

/**
 * In-memory implementation of the push and pull contract of apps/api (D06, D07, I02, I03):
 * idempotent by event ID with a content hash, atomic batches (422 with `aborted` results),
 * conflict flags and versions from core `stampEvent`, and paged pulls. A script of
 * `NetAction`s decides what happens to each coming request.
 */
export class FakeServer {
  readonly groupId: string;
  token: string;
  log: StoredEvent[];
  state: ProjectionState;
  private readonly hashes = new Map<string, string>();
  /** Actions for the next requests, in order. Empty means `mode`. */
  script: NetAction[] = [];
  /** Action when the script is empty. */
  mode: NetAction = 'ok';
  /** Most events one push may hold before a 413 `batch_too_large` (body size stand-in). */
  maxBatch = Infinity;
  /** Event IDs that the database cannot store: a push that holds one gets 422 `data_rejected`. */
  unstorableIds = new Set<string>();
  /** Gives a push reason code for an event that the server refuses, or null (rate and batch rules). */
  rejectWhen: ((event: ClientEvent) => PushErrorCode | null) | null = null;
  /** True: every stored event is reported with `clock_ahead: true`. */
  clockAhead = false;
  /** Seq left out of the next pull page once, to make a gap. */
  dropFromNextPull: number | null = null;
  /** Every request the server saw, in order. */
  readonly requests: { kind: 'push' | 'pull'; ids: string[]; after?: number }[] = [];
  /** Every event ID that reached the push handler, with repeats. */
  readonly pushedIds: string[] = [];
  private tick = 0;

  constructor(groupId: string, token: string, seed: readonly StoredEvent[]) {
    this.groupId = groupId;
    this.token = token;
    this.log = [...seed];
    this.state = project(seed, groupId);
    for (const e of seed) this.hashes.set(e.id, canonical(e, true));
  }

  /** `fetch` replacement. */
  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://local');
    const action = this.script.shift() ?? this.mode;
    if (action === 'offline') throw new TypeError('Failed to fetch');
    if (typeof action === 'object') {
      return json({ error: { code: action.code ?? 'server_error', message: 'x' } }, action.status);
    }
    const match = /^\/v1\/groups\/([^/]+)\/events$/.exec(url.pathname);
    if (match === null) return json({ error: { code: 'not_found', message: 'x' } }, 404);
    const auth = new Headers(init?.headers).get('Authorization');
    let response: Response;
    if (auth !== `Bearer ${this.token}` || match[1] !== this.groupId) {
      response = json({ error: { code: 'unauthorized', message: 'x' } }, 401);
    } else if ((init?.method ?? 'GET') === 'POST') {
      response = this.handlePush(JSON.parse(String(init?.body)));
    } else {
      response = this.handlePull(url.searchParams);
    }
    if (action === 'lose') throw new TypeError('Network connection lost');
    return response;
  };

  /** Push as another client would, bypassing the network. Returns the results. */
  pushDirect(events: readonly ClientEvent[]): PushResult[] {
    const res = this.append(events);
    return res.results;
  }

  private handlePush(body: unknown): Response {
    const parsed = PushRequest.safeParse(body);
    if (!parsed.success) {
      return json({ error: { code: 'invalid_request', message: 'x' } }, 400);
    }
    this.requests.push({ kind: 'push', ids: parsed.data.events.map((e) => e.id) });
    this.pushedIds.push(...parsed.data.events.map((e) => e.id));
    if (parsed.data.events.length > this.maxBatch) {
      return json({ error: { code: BATCH_TOO_LARGE_CODE, message: 'x' } }, 413);
    }
    if (parsed.data.events.some((e) => this.unstorableIds.has(e.id))) {
      return json({ error: { code: DATA_REJECTED_CODE, message: 'x' } }, 422);
    }
    const out = this.append(parsed.data.events);
    if (!out.accepted) {
      return json(
        {
          error: { code: 'events_rejected', message: 'x' },
          results: out.results,
          head_seq: this.log.length,
        },
        422,
      );
    }
    return json({ results: out.results, head_seq: this.log.length });
  }

  private append(events: readonly ClientEvent[]): { accepted: boolean; results: PushResult[] } {
    let state = this.state;
    let head = this.log.length;
    const planned = new Map<string, { hash: string; seq: number; conflict: boolean }>();
    const toInsert: StoredEvent[] = [];
    let results: PushResult[] = [];
    let failed = false;
    for (const e of events) {
      const hash = canonical(e, true);
      const prior = this.hashes.get(e.id);
      if (prior !== undefined) {
        const stored = this.log.find((x) => x.id === e.id) as StoredEvent;
        if (prior === hash) {
          results.push({
            id: e.id,
            status: 'duplicate',
            seq: stored.seq,
            conflict: stored.conflict,
            code: null,
            reason: null,
            entity_version: stored.entity_version,
            server_ts: stored.server_ts,
            clock_ahead: false,
          });
        } else {
          failed = true;
          results.push(failure(e.id, 'id_reuse', 'ID_REUSE'));
        }
        continue;
      }
      const twin = planned.get(e.id);
      if (twin !== undefined) {
        if (twin.hash === hash) {
          results.push({
            id: e.id,
            status: 'duplicate',
            seq: twin.seq,
            conflict: twin.conflict,
            code: null,
            reason: null,
            entity_version: null,
            server_ts: null,
            clock_ahead: false,
          });
        } else {
          failed = true;
          results.push(failure(e.id, 'id_reuse', 'ID_REUSE'));
        }
        continue;
      }
      if (e.group_id !== this.groupId) {
        failed = true;
        results.push(failure(e.id, 'invalid', 'WRONG_GROUP'));
        continue;
      }
      const author = e.author_member_id;
      const authorOk =
        (author !== null && state.members[author] !== undefined) ||
        (e.type === 'member.added' && String(e.entity_id) === author);
      if (!authorOk) {
        failed = true;
        results.push(failure(e.id, 'invalid', 'AUTHOR_NOT_MEMBER'));
        continue;
      }
      const refusal = this.rejectWhen?.(e) ?? null;
      if (refusal !== null) {
        failed = true;
        results.push(failure(e.id, 'invalid', refusal));
        continue;
      }
      this.tick += 1;
      const serverTs = new Date(Date.UTC(2026, 0, 1, 0, 0, this.tick)).toISOString();
      const stored = stampEvent(state, e, { seq: head + 1, serverTs });
      try {
        state = applyEvent(state, stored);
      } catch (err) {
        if (!(err instanceof ProjectionError)) throw err;
        failed = true;
        results.push(failure(e.id, 'invalid', err.code as PushErrorCode));
        continue;
      }
      head = stored.seq;
      planned.set(e.id, { hash, seq: stored.seq, conflict: stored.conflict });
      toInsert.push(stored);
      results.push({
        id: e.id,
        status: 'inserted',
        seq: stored.seq,
        conflict: stored.conflict,
        code: null,
        reason: null,
        entity_version: stored.entity_version,
        server_ts: stored.server_ts,
        clock_ahead: this.clockAhead,
      });
    }
    if (failed) {
      results = results.map((r) =>
        (r.status === 'inserted' || r.status === 'duplicate') && planned.has(r.id)
          ? failure(r.id, 'aborted', 'ABORTED')
          : r,
      );
      return { accepted: false, results };
    }
    for (const s of toInsert) {
      this.log.push(s);
      this.hashes.set(s.id, planned.get(s.id)?.hash ?? '');
    }
    this.state = state;
    return { accepted: true, results };
  }

  private handlePull(params: URLSearchParams): Response {
    const after = Number(params.get('after') ?? 0);
    const limit = Math.min(Number(params.get('limit') ?? MAX_PULL_LIMIT), MAX_PULL_LIMIT);
    this.requests.push({ kind: 'pull', ids: [], after });
    const head = this.log.length;
    let page = this.log.filter((e) => e.seq > after).slice(0, limit);
    const next = page.at(-1)?.seq ?? after;
    if (this.dropFromNextPull !== null && page.some((e) => e.seq === this.dropFromNextPull)) {
      const drop = this.dropFromNextPull;
      page = page.filter((e) => e.seq !== drop);
      this.dropFromNextPull = null;
    }
    return json({ events: page, next, has_more: next < head, head_seq: head });
  }
}
