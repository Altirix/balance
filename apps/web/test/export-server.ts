import { applyEvent, emptyState, stampEvent } from '@balance/core';
import {
  CreateGroupRequest,
  type ClientEvent,
  type PushErrorCode,
  type StoredEvent,
} from '@balance/schema';
import { FakeServer } from './sync/fake-server';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * A fake API for the import tests: `POST /v1/groups` makes a group like the real route (the same
 * request schema), and the push and pull routes of each group come from the sync `FakeServer`.
 */
export class ImportServer {
  readonly groups = new Map<string, FakeServer>();
  /** Group creates that reached the server. */
  creates = 0;
  /** When set, the next create answers with this HTTP status. */
  failCreate: number | null = null;
  /** Reason code for an event that every group of this server refuses, or null. */
  rejectWhen: ((event: ClientEvent) => PushErrorCode | null) | null = null;

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://local');
    if (url.pathname === '/v1/groups' && (init?.method ?? 'GET') === 'POST') {
      return this.create(init);
    }
    const match = /^\/v1\/groups\/([^/]+)\//.exec(url.pathname);
    const server = match === null ? undefined : this.groups.get(match[1] as string);
    if (server === undefined) return json({ error: { code: 'not_found', message: 'x' } }, 404);
    return server.fetch(input, init);
  };

  private create(init?: RequestInit): Response {
    if (this.failCreate !== null) {
      const status = this.failCreate;
      this.failCreate = null;
      return json({ error: { code: 'server_error', message: 'x' } }, status);
    }
    const auth = new Headers(init?.headers).get('Authorization') ?? '';
    const token = auth.replace(/^Bearer /, '');
    const parsed = CreateGroupRequest.safeParse(JSON.parse(String(init?.body)));
    if (!parsed.success) return json({ error: { code: 'invalid_request', message: 'x' } }, 400);
    this.creates += 1;
    const events = parsed.data.events;
    const groupId = events[0]?.group_id as string;
    const existing = this.groups.get(groupId);
    if (existing !== undefined) {
      // A retry with the same events gets the same answer.
      return json(this.answer(groupId, existing.log), 201);
    }
    let state = emptyState(groupId);
    const stored: StoredEvent[] = [];
    for (const [index, event] of events.entries()) {
      const next = stampEvent(state, event, {
        seq: index + 1,
        serverTs: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      });
      state = applyEvent(state, next);
      stored.push(next);
    }
    const made = new FakeServer(groupId, token, stored);
    made.rejectWhen = (event) => this.rejectWhen?.(event) ?? null;
    this.groups.set(groupId, made);
    return json(this.answer(groupId, stored), 201);
  }

  private answer(groupId: string, log: readonly StoredEvent[]) {
    return {
      group_id: groupId,
      head_seq: log.length,
      results: log.map((e) => ({
        id: e.id,
        status: 'inserted',
        seq: e.seq,
        conflict: false,
        code: null,
        reason: null,
        entity_version: e.entity_version,
        server_ts: e.server_ts,
        clock_ahead: false,
      })),
    };
  }
}
