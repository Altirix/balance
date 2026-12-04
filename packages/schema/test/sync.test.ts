import { describe, expect, it } from 'vitest';
import {
  MAX_PUSH_EVENTS,
  PullQuery,
  PullResponse,
  PushRejectedResponse,
  PushRequest,
  PushResponse,
  newId,
} from '../src/index';
import { ids } from './fixtures';

const event = {
  id: newId(),
  group_id: ids.group,
  type: 'expense.deleted',
  entity_type: 'expense',
  entity_id: ids.expense,
  base_version: 2,
  author_kind: 'member',
  author_member_id: ids.ana,
  device_id: 'dA-0123456789',
  batch_id: null,
  client_ts: '2026-01-05T10:00:00.000Z',
  schema_version: 1,
  payload: {},
};

describe('sync bodies', () => {
  it('accepts a push batch and rejects an empty or oversize one', () => {
    expect(PushRequest.safeParse({ events: [event] }).success).toBe(true);
    expect(PushRequest.safeParse({ events: [] }).success).toBe(false);
    const many = Array.from({ length: MAX_PUSH_EVENTS + 1 }, () => event);
    expect(PushRequest.safeParse({ events: many }).success).toBe(false);
  });

  it('checks push results', () => {
    const ok = {
      id: event.id,
      status: 'duplicate',
      seq: 4,
      conflict: false,
      code: null,
      reason: null,
      entity_version: null,
      server_ts: null,
      clock_ahead: false,
    };
    expect(PushResponse.safeParse({ results: [ok], head_seq: 9 }).success).toBe(true);
    expect(PushResponse.safeParse({ results: [ok] }).success).toBe(false);
    expect(
      PushResponse.safeParse({ results: [{ ...ok, status: 'ok' }], head_seq: 9 }).success,
    ).toBe(false);
    const bad = { ...ok, status: 'invalid', seq: null, code: 'UNKNOWN_ENTITY', reason: 'x' };
    expect(
      PushResponse.safeParse({ results: [{ ...bad, code: 'NOPE' }], head_seq: 9 }).success,
    ).toBe(false);
    const aborted = { ...bad, status: 'aborted', code: 'ABORTED' };
    const rejected = {
      error: { code: 'events_rejected', message: 'No event was stored.' },
      results: [bad, aborted],
      head_seq: 3,
    };
    expect(PushRejectedResponse.safeParse(rejected).success).toBe(true);
    expect(
      PushRejectedResponse.safeParse({ ...rejected, error: { code: 'other', message: '' } })
        .success,
    ).toBe(false);
    expect(
      PushResponse.safeParse({ results: [{ ...ok, reason: 'x'.repeat(501) }], head_seq: 1 })
        .success,
    ).toBe(false);
  });

  it('coerces the pull query', () => {
    expect(PullQuery.parse({ after: '12', limit: '50' })).toEqual({ after: 12, limit: 50 });
    expect(PullQuery.safeParse({ after: '-1' }).success).toBe(false);
  });

  it('checks a pull page with stored events', () => {
    const stored = {
      ...event,
      seq: 9,
      entity_version: 3,
      conflict: false,
      server_ts: event.client_ts,
    };
    const page = { events: [stored], next: 9, has_more: false, head_seq: 9 };
    expect(PullResponse.safeParse(page).success).toBe(true);
    expect(PullResponse.safeParse({ ...page, head_seq: undefined }).success).toBe(false);
    expect(PullResponse.safeParse({ ...page, events: [event] }).success).toBe(false);
  });
});
