import { ClientEvent, CreateGroupRequest, GroupToken, PullResponse } from '@balance/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  buildCreateGroupRequest,
  createGroup,
  getGroup,
  pullEvents,
} from '../src/api/client';
import { buildCreateGroupEvents } from '../src/group/events';
import { toStoredEvent } from '../src/group/local';
import { newGroupToken } from '../src/group/token';
import { TOKEN, json, sampleLog } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init ?? {})),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('group token', () => {
  it('is 22 base64url characters from 16 random bytes', () => {
    const a = newGroupToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(GroupToken.safeParse(a).success).toBe(true);
    expect(newGroupToken()).not.toBe(a);
  });
});

describe('createGroup', () => {
  const built = buildCreateGroupEvents({
    name: 'Trip',
    baseCurrency: 'EUR',
    timeZone: 'Europe/Paris',
    creatorName: 'Ana',
    otherNames: ['Ben'],
    deviceId: 'device-of-ana',
  });

  it('sends the client token as Bearer and the events as the body', async () => {
    const fetchMock = mockFetch(() =>
      json(
        {
          group_id: built.groupId,
          head_seq: 3,
          results: built.events.map((e, i) => ({
            id: e.id,
            status: 'inserted',
            seq: i + 1,
            conflict: false,
            reason: null,
          })),
        },
        201,
      ),
    );
    const result = await createGroup(TOKEN, built.events);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/v1/groups');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(
      buildCreateGroupRequest(TOKEN, built.events).body,
    );
    expect(JSON.parse(String(init.body))).toEqual({ events: built.events });
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(CreateGroupRequest.safeParse(JSON.parse(String(init.body))).success).toBe(true);
    expect(String(init.body)).not.toContain(TOKEN);
    expect(result.groupId).toBe(built.groupId);
    expect(result.seqById.get(built.events[2]!.id)).toBe(3);
  });

  it('tolerates a reply that also carries a token', async () => {
    mockFetch(() => json({ group_id: built.groupId, token: TOKEN, head_seq: 3, results: [] }, 201));
    const result = await createGroup(TOKEN, built.events);
    expect(result.groupId).toBe(built.groupId);
    expect(result).not.toHaveProperty('token');
  });

  it('builds events that validate and follow the create rules', () => {
    const [created, creator, ben] = built.events.map((e) => ClientEvent.parse(e));
    expect(created?.type).toBe('group.created');
    expect(created?.entity_id).toBe(built.groupId);
    expect(creator?.type).toBe('member.added');
    expect(creator?.entity_id).toBe(built.creatorId);
    expect(ben?.entity_id).not.toBe(built.creatorId);
    for (const e of built.events) {
      expect(e.author_member_id).toBe(built.creatorId);
      expect(e.group_id).toBe(built.groupId);
      expect(e.base_version).toBe(0);
      expect(e.batch_id).toBeNull();
      expect(e.device_id).toBe('device-of-ana');
    }
  });
});

describe('errors', () => {
  it('maps a JSON error body to a typed ApiError without leaking the token', async () => {
    mockFetch(() => json({ error: { code: 'unauthorized', message: 'Bad token' } }, 401));
    const error = await getGroup(sampleLog().groupId, TOKEN).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind: 'http', status: 401, code: 'unauthorized' });
    expect((error as ApiError).isAccessDenied).toBe(true);
    expect(String((error as ApiError).message)).not.toContain(TOKEN);
  });

  it('maps a lost connection to a network error', async () => {
    mockFetch(() => Promise.reject(new TypeError('Failed to fetch')) as never);
    await expect(getGroup(sampleLog().groupId, TOKEN)).rejects.toMatchObject({
      kind: 'network',
      status: 0,
    });
  });

  it('rejects a reply that is not JSON or not the expected shape', async () => {
    mockFetch(() => new Response('<html>', { status: 200 }));
    await expect(getGroup(sampleLog().groupId, TOKEN)).rejects.toMatchObject({ kind: 'response' });
    mockFetch(() => json({ nope: true }));
    await expect(pullEvents(sampleLog().groupId, TOKEN)).rejects.toMatchObject({
      kind: 'response',
    });
  });
});

describe('getGroup and pullEvents', () => {
  it('sends the Bearer token and reads group metadata', async () => {
    const log = sampleLog();
    const fetchMock = mockFetch(() =>
      json({
        id: log.groupId,
        name: 'Flat 12',
        base_currency: 'GBP',
        time_zone: 'Europe/London',
        head_seq: 3,
      }),
    );
    const info = await getGroup(log.groupId, TOKEN);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/v1/groups/${log.groupId}`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(info.name).toBe('Flat 12');
  });

  it('pulls a page after a cursor with a limit', async () => {
    const log = sampleLog();
    const body = { events: log.stored, next: 4, has_more: false, head_seq: 4 };
    expect(PullResponse.safeParse(body).success).toBe(true);
    const fetchMock = mockFetch(() => json(body));
    const page = await pullEvents(log.groupId, TOKEN, { after: 0, limit: 500 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`/v1/groups/${log.groupId}/events?after=0&limit=500`);
    expect(init.method).toBe('GET');
    expect(init.cache).toBe('no-store');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect(page.events).toHaveLength(4);
    expect(page.next).toBe(4);
    expect(page.hasMore).toBe(false);
  });

  it('stores events in the stored form the schema accepts', () => {
    const log = sampleLog();
    const again = toStoredEvent(log.events[0]!, 1);
    expect(again.seq).toBe(1);
  });
});
