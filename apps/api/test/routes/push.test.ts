import { beforeEach, describe, expect, it } from 'vitest';
import { PushStatusResponse, newId } from '@balance/schema';
import type { Hono } from 'hono';
import { newGroupToken } from '../../src/auth/token';
import { createApp } from '../../src/app';
import type { Database } from '../../src/db/client';
import { CREATOR, openTestDb } from '../db/helpers';
import {
  createGroup,
  deviceHeaders,
  expectCode,
  oneMember,
  postAs,
  push,
  type Group,
} from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

const DAY_MS = 86_400_000;
let app: Hono;
let g: Group;
let BEN: string;
let now: number;

beforeEach(async () => {
  now = Date.now();
  app = createApp({
    config: { maxBodyBytes: 1_048_576, version: 'test' },
    limits: PERMISSIVE_TEST_LIMITS,
    db: (await openTestDb()).db as Database,
    push: true,
    now: () => now,
  });
  g = await createGroup(app);
  BEN = await addMember('Ben');
}, 60_000);

async function addMember(name: string): Promise<string> {
  const event = oneMember(g, name);
  await push(app, g, [event]);
  return event.entity_id;
}

const device = (fields: object = {}) => ({
  member_id: BEN,
  endpoint: 'https://fcm.googleapis.com/fcm/send/ben',
  p256dh: `B${'A'.repeat(86)}`,
  auth: 'A'.repeat(22),
  kinds: ['reminders'],
  ...fields,
});
const subscribe = (fields?: object) => postAs(app, `/groups/${g.id}/push`, g, device(fields));
const remind = async () => {
  const path = `/groups/${g.id}/members/${BEN}/remind`;
  const response = await postAs(app, path, g, { from_member_id: CREATOR });
  return ((await response.json()) as { result: string }).result;
};
async function reachable(creds: { token: string } = g): Promise<string[]> {
  const response = await app.request(`/v1/groups/${g.id}/push`, { headers: deviceHeaders(creds) });
  return PushStatusResponse.parse(await response.json()).reachable;
}

describe('push subscriptions', () => {
  it('lists a member once a device takes reminders, until the device is removed', async () => {
    await subscribe();
    expect(await reachable()).toEqual([BEN]);

    await postAs(app, `/groups/${g.id}/push/remove`, g, { endpoint: device().endpoint });
    expect(await reachable()).toEqual([]);
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/x',
    'https://fcm.googleapis.com:8443/fcm/send/x',
    'https://fcm.googleapis.com.example.org/x',
    'https://push.apple.com.example.org/x',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/x',
  ])('refuses %s, which is no push service', async (endpoint) => {
    await expectCode(await subscribe({ endpoint }), 400, 'invalid_request');
  });

  it('refuses a device for someone who is no member', async () => {
    await expectCode(await subscribe({ member_id: newId() }), 422, 'unknown_member');
  });

  it('keeps a member reachable when another member adds more devices than a group keeps', async () => {
    await subscribe();
    const crowd = await addMember('Crowd');
    for (let i = 0; i < 201; i += 1) {
      const endpoint = `https://fcm.googleapis.com/fcm/send/${i}`;
      await subscribe({ member_id: crowd, endpoint });
    }

    expect(await reachable()).toContain(BEN);
  });

  it('ends with the group link: a new link drops every device', async () => {
    await subscribe();
    const token = newGroupToken();
    const body = { token, grant: newGroupToken(), device_id: 'device-a-0001' };
    await postAs(app, `/groups/${g.id}/link`, g, body);

    expect(await reachable({ token })).toEqual([]);
  });
});

describe('reminders to pay', () => {
  it('says when the member takes no reminders', async () => {
    await subscribe({ kinds: ['expenses'] });
    expect(await remind()).toBe('off');
  });

  it('reaches a member once a day', async () => {
    await subscribe();
    expect(await remind()).toBe('sent');
    now += DAY_MS / 2;
    expect(await remind()).toBe('recent');
    now += DAY_MS;
    expect(await remind()).toBe('sent');
  });
});
