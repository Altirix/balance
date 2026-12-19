import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccountResponse, GroupResponse, newId } from '@balance/schema';
import { accessOf, type AccessClass } from '../../src/auth/access';
import { applySsoOnly } from '../../src/db/account-sso';
import { newGroupToken } from '../../src/auth/token';
import { CREATOR, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import {
  bearer,
  createAccount,
  DEVICE,
  expectError,
  fullApp,
  PIN,
  send,
  setFirstPin,
  type FullApp,
} from './v06-app-fixture';

/**
 * Route inventory (0.6 goal 1). Every route of the app, with every optional part on, must have a
 * row here, and its gate must declare the same class (`auth/access.ts`). A new route that is not
 * classified, or whose gate declares no class or another one, fails the first tests. Each class
 * then proves its refusals through the real app.
 */
type AuthClass = AccessClass;

const ROUTES: Record<string, AuthClass> = {
  'GET /v1/healthz': 'public',
  'GET /v1/instance': 'public',
  'GET /v1/rates': 'public',
  'GET /v1/scan/status': 'public',
  'GET /v1/demo': 'demo',
  'POST /v1/groups': 'group-create',

  'POST /v1/groups/:id/unlock': 'group-token',

  'GET /v1/groups/:id': 'group-grant',
  'POST /v1/groups/:id/events': 'group-grant',
  'GET /v1/groups/:id/events': 'group-grant',
  'GET /v1/groups/:id/stream': 'group-grant',
  'GET /v1/groups/:id/security-log': 'group-grant',
  'POST /v1/groups/:id/pin': 'group-grant',
  'POST /v1/groups/:id/pin/remove': 'group-grant',
  'POST /v1/groups/:id/link': 'group-grant',
  'POST /v1/groups/:id/delete': 'group-grant',
  'POST /v1/groups/:id/keep': 'group-grant',
  'POST /v1/groups/:id/scan': 'group-grant',
  'GET /v1/groups/:id/scan/:jobId': 'group-grant',
  'PUT /v1/groups/:id/attachments/:attachmentId': 'group-grant',
  'GET /v1/groups/:id/attachments/:attachmentId': 'group-grant',
  // A reset may be started by any holder of the link (D52): the account is optional.
  'POST /v1/groups/:id/members/:memberId/reset': 'group-grant',

  'POST /v1/groups/:id/members/:memberId/link': 'group-grant-session',
  'POST /v1/groups/:id/members/:memberId/unlink': 'group-grant-session',
  'POST /v1/groups/:id/members/:memberId/claim-link': 'group-grant-session',
  'POST /v1/groups/:id/members/:memberId/admin': 'group-grant-session',
  'POST /v1/groups/:id/members/:memberId/admin/leave': 'group-grant-session',
  'POST /v1/groups/:id/members/:memberId/reset/vote': 'group-grant-session',
  'POST /v1/groups/:id/members/:memberId/reset/cancel': 'group-grant-session',

  // Sign-in routes of a device with no session yet: each has the account IP budget.
  'POST /v1/accounts/options/create': 'public',
  'POST /v1/accounts': 'public',
  'POST /v1/accounts/options/sign-in': 'public',
  'POST /v1/accounts/sign-in': 'public',
  'POST /v1/accounts/recover': 'public',
  'POST /v1/accounts/pair': 'public',
  'POST /v1/accounts/device-code': 'public',
  'POST /v1/accounts/device-code/claim': 'public',
  'POST /v1/accounts/sso/start': 'public',
  'GET /v1/accounts/sso/callback': 'public',

  'GET /v1/accounts/me': 'account-any-session',
  'POST /v1/accounts/me/sign-out': 'account-any-session',
  'POST /v1/accounts/me/delete': 'account-any-session',
  'POST /v1/accounts/me/sso/start': 'account-any-session',

  'POST /v1/accounts/me/options/passkey': 'account-session',
  'POST /v1/accounts/me/passkeys': 'account-session',
  'POST /v1/accounts/me/passkeys/:passkeyId/remove': 'account-session',
  'POST /v1/accounts/me/recovery': 'account-session',
  'POST /v1/accounts/me/pair': 'account-session',
  'POST /v1/accounts/me/device-code/peek': 'account-session',
  'POST /v1/accounts/me/device-code/approve': 'account-session',
  'POST /v1/accounts/me/sso/unlink': 'account-session',
  'POST /v1/accounts/me/sso/move': 'account-session',
};

/**
 * Every `ALL` row of the app (`use()` middleware, or a handler for every method), with how many
 * there are. Each runs before the routes of its path. A new one must be listed here, so an
 * `all()` handler cannot hide from the inventory (Fable review, B1).
 */
const ALL_ROWS: Record<string, number> = {
  // Same origin only, the security headers, and the JSON body limit.
  'ALL /*': 3,
  // The group gate of the routes of one path.
  'ALL /v1/groups/:id/events': 1,
  'ALL /v1/groups/:id/stream': 1,
  'ALL /v1/groups/:id/attachments/:attachmentId': 1,
  // The scan: the drop mark, then the group gate.
  'ALL /v1/groups/:id/scan': 2,
  'ALL /v1/groups/:id/scan/:jobId': 2,
};

type AppRoutes = FullApp['app']['routes'];

/** `METHOD /path` of every handler route of the app: the rows that are not `ALL`. */
function registeredRoutes(routes: AppRoutes): string[] {
  const keys = routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`);
  return [...new Set(keys)].sort();
}

/** The `ALL` rows of the app, with their counts. */
function allRows(routes: AppRoutes): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of routes.filter((row) => row.method === 'ALL')) {
    const key = `ALL ${r.path}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

/** The classes that the gates of a route declare: on its own rows, and on `ALL` rows of its path. */
function declaredClasses(routes: AppRoutes, key: string): AccessClass[] {
  const [method, path] = key.split(' ');
  return routes
    .filter((r) => r.path === path && (r.method === method || r.method === 'ALL'))
    .map((r) => accessOf(r.handler))
    .filter((c) => c !== undefined);
}

const routesOf = (cls: AuthClass) =>
  Object.entries(ROUTES)
    .filter(([, c]) => c === cls)
    .map(([key]) => key);

/** The method and the concrete path of a route row, for a group ID. */
function concrete(key: string, groupId: string): [string, string] {
  const [method = '', pattern = ''] = key.split(' ');
  const path = pattern
    .replace(':id', groupId)
    .replace(':memberId', newId())
    .replace(':attachmentId', newId())
    .replace(':jobId', 'a'.repeat(22))
    .replace(':passkeyId', '1');
  return [method, path];
}

/** Sends a request to a route row with these headers, and a JSON body for a POST or PUT. */
function hit(full: FullApp, key: string, groupId: string, headers: Record<string, string>) {
  const [method, path] = concrete(key, groupId);
  return send(full.app, method, path, headers, method === 'GET' ? undefined : {});
}

let t: TestDb;
let full: FullApp;

beforeEach(async () => {
  t = await openTestDb();
  full = fullApp(t);
});

afterEach(() => full.scan.close());

describe('route inventory', () => {
  it('classifies every route of the app, and lists no route that is gone', () => {
    expect(registeredRoutes(full.app.routes)).toEqual(Object.keys(ROUTES).sort());
  });

  it('lists every ALL row of the app (Fable review, B1)', () => {
    expect(allRows(full.app.routes)).toEqual(ALL_ROWS);
  });

  it('runs each route through exactly one gate, which declares its class (Fable review, B1)', () => {
    for (const key of registeredRoutes(full.app.routes)) {
      expect({ key, declared: declaredClasses(full.app.routes, key) }).toEqual({
        key,
        declared: [ROUTES[key]],
      });
    }
  });
});

describe('public routes', () => {
  it('answer without any credential', async () => {
    for (const key of [...routesOf('public'), ...routesOf('demo')]) {
      const res = await hit(full, key, newId(), {});
      expect({ key, refused: [401, 403, 410].includes(res.status) }).toEqual({
        key,
        refused: false,
      });
    }
  });

  it('the demo link is not found while the demo switch is off', async () => {
    const off = fullApp(t, { demo: { enabled: () => false } });
    try {
      await expectError(await send(off.app, 'GET', '/v1/demo'), 404, 'not_found');
    } finally {
      off.scan.close();
    }
  });
});

describe('group create', () => {
  it('needs a well-formed new token', async () => {
    for (const headers of [{}, bearer('short'), { authorization: `Basic ${newGroupToken()}` }]) {
      await expectError(await hit(full, 'POST /v1/groups', '', headers), 400, 'invalid_token');
    }
  });

  it('is closed when only the operator creates groups', async () => {
    const closed = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      config: { maxBodyBytes: 1_048_576, version: 'test', groupCreation: 'operator' },
    });
    const res = await send(closed, 'POST', '/v1/groups', bearer(newGroupToken()), {});
    await expectError(res, 403, 'group_creation_closed');
  });
});

const GROUP_ROUTES = [
  ...routesOf('group-token'),
  ...routesOf('group-grant'),
  ...routesOf('group-grant-session'),
];
const GRANT_ROUTES = [...routesOf('group-grant'), ...routesOf('group-grant-session')];

describe('group routes', () => {
  let g: Group;
  beforeEach(async () => {
    g = await createGroup(full.app);
  });

  it('refuse a request with no token, another scheme, or a malformed token with the uniform 401', async () => {
    const tries: Record<string, string>[] = [
      {},
      { authorization: `Basic ${g.token}` },
      { authorization: g.token },
      bearer(`${g.token}x`),
    ];
    for (const key of GROUP_ROUTES) {
      for (const headers of tries) {
        const res = await hit(full, key, g.id, headers);
        expect({ key, status: res.status, challenge: res.headers.get('www-authenticate') }).toEqual(
          { key, status: 401, challenge: 'Bearer' },
        );
        expect(await res.json()).toEqual({
          error: { code: 'unauthorized', message: 'Missing or invalid group token.' },
        });
      }
    }
  });

  it('refuse a well-formed token that opens no group', async () => {
    for (const key of GROUP_ROUTES) {
      const res = await hit(full, key, g.id, bearer(newGroupToken()));
      expect({ key, status: res.status }).toEqual({ key, status: 401 });
    }
  });

  it('refuse the token of another group on this group path (IDOR)', async () => {
    const other = await createGroup(full.app);
    for (const key of GROUP_ROUTES) {
      const res = await hit(full, key, g.id, bearer(other.token));
      expect({ key, status: res.status }).toEqual({ key, status: 401 });
    }
  });

  it('answer 410 group_deleted to the token of a deleted group', async () => {
    const res = await send(full.app, 'POST', `/v1/groups/${g.id}/delete`, bearer(g.token), {
      confirm_name: 'Flat 3',
    });
    expect(res.status).toBe(200);
    for (const key of GROUP_ROUTES) {
      const gone = await hit(full, key, g.id, bearer(g.token));
      expect({ key, status: gone.status }).toEqual({ key, status: 410 });
    }
  });

  it('need the PIN grant when the group has a PIN, except the unlock route', async () => {
    await setFirstPin(full.app, g);
    for (const key of GRANT_ROUTES) {
      for (const headers of [
        {},
        { 'x-pin-grant': newGroupToken() },
        { 'x-pin-grant': 'x' },
      ] as Record<string, string>[]) {
        const res = await hit(full, key, g.id, { ...bearer(g.token), ...headers });
        expect({ key, status: res.status }).toEqual({ key, status: 403 });
      }
    }
    // The unlock route reads the body: an empty one is a 400, not a missing grant.
    for (const key of routesOf('group-token')) {
      await expectError(await hit(full, key, g.id, bearer(g.token)), 400, 'invalid_request');
    }
  });

  it('refuse a grant that a PIN change revoked', async () => {
    const old = await setFirstPin(full.app, g);
    const fresh = newGroupToken();
    const change = await send(
      full.app,
      'POST',
      `/v1/groups/${g.id}/pin`,
      { ...bearer(g.token), 'x-pin-grant': old },
      { current_pin: PIN, new_pin: '730215', grant: fresh, device_id: DEVICE },
    );
    expect(change.status).toBe(200);
    for (const key of GRANT_ROUTES) {
      const res = await hit(full, key, g.id, { ...bearer(g.token), 'x-pin-grant': old });
      expect({ key, status: res.status }).toEqual({ key, status: 403 });
    }
    const ok = await send(full.app, 'GET', `/v1/groups/${g.id}`, {
      ...bearer(g.token),
      'x-pin-grant': fresh,
    });
    expect(ok.status).toBe(200);
  });

  it('refuse a grant of another group', async () => {
    await setFirstPin(full.app, g);
    const other = await createGroup(full.app);
    const otherGrant = await setFirstPin(full.app, other);
    for (const key of GRANT_ROUTES) {
      const res = await hit(full, key, g.id, { ...bearer(g.token), 'x-pin-grant': otherGrant });
      expect({ key, status: res.status }).toEqual({ key, status: 403 });
    }
  });

  it('member actions need a signed-in account', async () => {
    for (const key of routesOf('group-grant-session')) {
      for (const session of [undefined, newGroupToken(), 'x']) {
        const headers: Record<string, string> =
          session === undefined ? {} : { 'x-account-session': session };
        const res = await hit(full, key, g.id, { ...bearer(g.token), ...headers });
        await expectError(res, 401, 'session_invalid');
      }
    }
  });
});

describe('account routes', () => {
  const ACCOUNT_ROUTES = [...routesOf('account-session'), ...routesOf('account-any-session')];

  it('refuse a missing, unknown, or malformed session', async () => {
    for (const key of ACCOUNT_ROUTES) {
      for (const session of [undefined, newGroupToken(), 'x', '']) {
        const headers: Record<string, string> =
          session === undefined ? {} : { 'x-account-session': session };
        await expectError(await hit(full, key, '', headers), 401, 'session_invalid');
      }
    }
  });

  it('do not take a group token as a session', async () => {
    const g = await createGroup(full.app);
    for (const key of ACCOUNT_ROUTES) {
      await expectError(await hit(full, key, '', bearer(g.token)), 401, 'session_invalid');
    }
  });

  it('a link-only session opens only the routes for any session', async () => {
    const a = await createAccount(full.app);
    await applySsoOnly(t.db, true);
    const ssoOnly = fullApp(t, {}, true);
    try {
      const headers = { 'x-account-session': a.session };
      for (const key of routesOf('account-session')) {
        await expectError(await hit(ssoOnly, key, '', headers), 403, 'sso_only');
      }
      const me = await send(ssoOnly.app, 'GET', '/v1/accounts/me', headers);
      expect(me.status).toBe(200);
    } finally {
      ssoOnly.scan.close();
    }
  });

  it('cannot remove a passkey of another account (IDOR)', async () => {
    const a = await createAccount(full.app);
    const b = await createAccount(full.app);
    const meB = AccountResponse.parse(
      await (
        await send(full.app, 'GET', '/v1/accounts/me', { 'x-account-session': b.session })
      ).json(),
    );
    const theirs = meB.passkeys[0]?.id;
    expect(theirs).toBeDefined();
    const res = await send(
      full.app,
      'POST',
      `/v1/accounts/me/passkeys/${theirs}/remove`,
      { 'x-account-session': a.session },
      {},
    );
    await expectError(res, 404, 'not_found');
    const after = AccountResponse.parse(
      await (
        await send(full.app, 'GET', '/v1/accounts/me', { 'x-account-session': b.session })
      ).json(),
    );
    expect(after.passkeys.map((p) => p.id)).toEqual([theirs]);
  });
});

describe('member links', () => {
  it('an account cannot unlink a member linked to another account (IDOR)', async () => {
    const g = await createGroup(full.app);
    const a = await createAccount(full.app);
    const b = await createAccount(full.app);
    const link = (session: string, action: string) =>
      send(
        full.app,
        'POST',
        `/v1/groups/${g.id}/members/${CREATOR}/${action}`,
        { ...bearer(g.token), 'x-account-session': session },
        {},
      );
    expect((await link(a.session, 'link')).status).toBe(200);
    await expectError(await link(b.session, 'unlink'), 404, 'not_found');
    const group = GroupResponse.parse(
      await (await send(full.app, 'GET', `/v1/groups/${g.id}`, bearer(g.token))).json(),
    );
    expect(group.member_links?.map((l) => l.member_id)).toEqual([CREATOR]);
  });
});

describe('body caps', () => {
  /** Routes that read a raw file in chunks under their own cap (attachment upload, scan). */
  const RAW_BODY = ['PUT /v1/groups/:id/attachments/:attachmentId', 'POST /v1/groups/:id/scan'];

  it('refuse a JSON body over the limit on every other route that takes a body', async () => {
    const small = fullApp(t, { config: { maxBodyBytes: 1_024, version: 'test' } });
    try {
      const g = await createGroup(small.app);
      const body = JSON.stringify({ pad: 'x'.repeat(2_048) });
      const withBody = Object.keys(ROUTES).filter(
        (key) => !key.startsWith('GET ') && !RAW_BODY.includes(key),
      );
      expect(withBody.length).toBeGreaterThan(30);
      for (const key of withBody) {
        const [method, path] = concrete(key, g.id);
        const res = await small.app.request(path, {
          method,
          body,
          headers: {
            ...bearer(g.token),
            'content-type': 'application/json',
            'content-length': String(body.length),
          },
        });
        expect({ key, status: res.status }).toEqual({ key, status: 413 });
      }
    } finally {
      small.scan.close();
    }
  });
});
