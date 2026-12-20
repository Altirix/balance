import { expect } from 'vitest';
import { newId } from '@balance/schema';
import type { Hono } from 'hono';
import { createApp, type AppDeps } from '../../src/app';
import { newGroupToken } from '../../src/auth/token';
import { CREATOR, groupCreated, memberAdded, type TestDb } from '../db/helpers';
import { PERMISSIVE_TEST_LIMITS } from './limits';
import type { ClientEvent } from '@balance/schema';
import type { LimitsConfig } from '../../src/config';

/** Builds limits from the permissive ones with some values replaced. */
export function limitsWith(
  rate: Partial<LimitsConfig['rate']> = {},
  quota: Partial<LimitsConfig['quota']> = {},
  sync: Partial<LimitsConfig['sync']> = {},
): LimitsConfig {
  return {
    rate: { ...PERMISSIVE_TEST_LIMITS.rate, ...rate },
    quota: { ...PERMISSIVE_TEST_LIMITS.quota, ...quota },
    sync: { ...PERMISSIVE_TEST_LIMITS.sync, ...sync },
    stream: PERMISSIVE_TEST_LIMITS.stream,
    upload: PERMISSIVE_TEST_LIMITS.upload,
    retention: PERMISSIVE_TEST_LIMITS.retention,
    scan: PERMISSIVE_TEST_LIMITS.scan,
    rateFetch: PERMISSIVE_TEST_LIMITS.rateFetch,
    demo: PERMISSIVE_TEST_LIMITS.demo,
  };
}

/** Node server environment stand-in: the socket address of the caller. */
export function socket(ip: string) {
  return { incoming: { socket: { remoteAddress: ip } } };
}

/** Builds an app on the test database. */
export function makeApp(t: TestDb, limits: LimitsConfig, extra: Partial<AppDeps> = {}): Hono {
  return createApp({
    config: { maxBodyBytes: 1_048_576, version: 'test', ...extra.config },
    db: t.db,
    limits,
    ...extra,
  });
}

/** The address requests come from unless a test says otherwise. */
export const TEST_IP = '198.51.100.1';

/** POSTs `body` to `/v1<path>` as JSON (a string is sent as it is) from `ip`. */
export function post(
  app: Hono,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  ip = TEST_IP,
) {
  return app.request(
    `/v1${path}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined
        ? {}
        : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    },
    socket(ip),
  );
}

/** What a group device sends: its token and, once the group has a PIN, its grant. */
export interface Creds {
  token: string;
  grant?: string;
}

/** The headers of a request from a group device. */
export function deviceHeaders(c: Creds): Record<string, string> {
  const h: Record<string, string> = { authorization: `Bearer ${c.token}` };
  if (c.grant !== undefined) h['x-pin-grant'] = c.grant;
  return h;
}

/** POSTs `body` to `/v1<path>` as JSON from the device `c`. */
export function postAs(app: Hono, path: string, c: Creds, body?: unknown, ip = TEST_IP) {
  return post(app, path, body, deviceHeaders(c), ip);
}

/** The error code of an answer, if it has one. */
export async function errorCode(res: Response): Promise<string | undefined> {
  return ((await res.json()) as { error?: { code?: string } }).error?.code;
}

/** Expects an error answer with this status and code. */
export async function expectCode(res: Response, status: number, code: string): Promise<void> {
  expect({ status: res.status, code: await errorCode(res) }).toEqual({ status, code });
}

/** A group made through the API. */
export interface Group {
  id: string;
  token: string;
}

/** Creates a group with creator `CREATOR`. Returns the response with the group. */
export async function createGroupRaw(
  app: Hono,
  ip = '198.51.100.1',
  extraMembers: ClientEvent[] = [],
): Promise<{ res: Response; group: Group }> {
  const id = newId();
  const token = newGroupToken();
  const res = await app.request(
    '/v1/groups',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        events: [
          groupCreated(id),
          memberAdded(id, 'Ana', CREATOR),
          ...extraMembers.map((e) => ({ ...e, group_id: id })),
        ],
      }),
    },
    socket(ip),
  );
  return { res, group: { id, token } };
}

/** Creates a group and expects 201. */
export async function createGroup(app: Hono, ip?: string): Promise<Group> {
  const { res, group } = await createGroupRaw(app, ip);
  expect(res.status).toBe(201);
  return group;
}

/** Pushes events as the group. */
export function push(app: Hono, g: Group, events: ClientEvent[], ip = '198.51.100.1') {
  return app.request(
    `/v1/groups/${g.id}/events`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${g.token}` },
      body: JSON.stringify({ events }),
    },
    socket(ip),
  );
}

/** Pulls the log as the group. */
export function pull(app: Hono, g: Group, ip = '198.51.100.1') {
  return app.request(
    `/v1/groups/${g.id}/events`,
    { headers: { authorization: `Bearer ${g.token}` } },
    socket(ip),
  );
}

/** One valid new-member event for a group. */
export function oneMember(g: Group, name: string): ClientEvent {
  return memberAdded(g.id, name);
}

/** Expects the uniform 429 body and a Retry-After header. */
export async function expectRateLimited(res: Response): Promise<void> {
  expect(res.status).toBe(429);
  expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
  expect(await res.json()).toEqual({
    error: { code: 'rate_limited', message: 'Too many requests. Try again later.' },
  });
}
