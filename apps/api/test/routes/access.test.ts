import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccountResponse, GroupResponse, newId } from '@balance/schema';
import type { AccessClass, Route } from '../../src/http/route';
import { ROUTES } from '../../src/routes/table';
import { applySsoOnly } from '../../src/db/accounts';
import { newGroupToken } from '../../src/auth/token';
import { CREATOR, openTestDb, type TestDb } from '../db/helpers';
import { createGroup, expectCode, makeApp, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import {
  bearer,
  createAccount,
  DEVICE,
  fullApp,
  PIN,
  send,
  setFirstPin,
  type FullApp,
} from './v06-app-fixture';

/**
 * The access test. `ACCESS` below is a fixed list of every `/v1` route of the app and its access
 * class, written here and not read from the code: the route table (`src/routes/table.ts`) must
 * match it both ways, so a new route or a changed class fails until this list is edited on
 * purpose. Every class then proves itself through the real app, with every optional part on: no
 * credentials are refused, another group's credentials are refused, and the right credentials get
 * past the gate.
 */

const ACCESS: Record<string, AccessClass> = {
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
  'POST /v1/groups/:id/scan/names': 'group-grant',
  'GET /v1/groups/:id/scan/:jobId': 'group-grant',
  'PUT /v1/groups/:id/attachments/:attachmentId': 'group-grant',
  'GET /v1/groups/:id/attachments/:attachmentId': 'group-grant',
  // A reset may be started by any holder of the link (D52): the account is optional.
  'POST /v1/groups/:id/members/:memberId/reset': 'group-grant',
  'GET /v1/groups/:id/push': 'group-grant',
  'POST /v1/groups/:id/push': 'group-grant',
  'POST /v1/groups/:id/push/remove': 'group-grant',
  'POST /v1/groups/:id/members/:memberId/remind': 'group-grant',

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

  // Any session, a link-only (SSO-only) one too: read, leave, and link the account.
  'GET /v1/accounts/me': 'account-any-session',
  'POST /v1/accounts/me/sign-out': 'account-any-session',
  'POST /v1/accounts/me/delete': 'account-any-session',
  'POST /v1/accounts/me/sso/start': 'account-any-session',

  // A full session only: what adds a way in, or moves the account.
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

/** `METHOD /v1/path` of a row of the table. */
const keyOf = (r: Route) => `${r.method} /v1${r.path}`;

const routesOf = (...classes: AccessClass[]) =>
  Object.entries(ACCESS)
    .filter(([, c]) => classes.includes(c))
    .map(([key]) => key);

/** The error codes of a refusal by a gate: what a right credential never gets. */
const GATE_CODES = ['unauthorized', 'pin_required', 'group_deleted', 'session_invalid', 'sso_only'];

/** The error code of an answer, or null. A live stream is closed unread. */
async function codeOf(res: Response): Promise<string | null> {
  if (res.headers.get('content-type')?.startsWith('text/event-stream') === true) {
    await res.body?.cancel();
    return null;
  }
  const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
  return body.error?.code ?? null;
}

type AppRoutes = FullApp['app']['routes'];

/** `METHOD /path` of every handler route of the app: the rows that are not `ALL`. */
function registeredRoutes(routes: AppRoutes): string[] {
  const keys = routes.filter((r) => r.method !== 'ALL').map((r) => `${r.method} ${r.path}`);
  return [...new Set(keys)].sort();
}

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

describe('route table', () => {
  it('gives every route the class of the fixed list, and lists no other route', () => {
    const table = Object.fromEntries(ROUTES.map((r) => [keyOf(r), r.access]));
    expect(table).toEqual(ACCESS);
    expect(ROUTES).toHaveLength(57);
    expect(Object.keys(ACCESS)).toHaveLength(57);
  });

  it('holds every route of the app once, and no route that is gone', () => {
    const keys = ROUTES.map(keyOf);
    expect(new Set(keys).size).toBe(keys.length);
    expect(registeredRoutes(full.app.routes)).toEqual([...keys].sort());
  });

  it('leaves no ALL row but the three of every request, so no handler hides from it (Fable review, B1)', () => {
    // Same origin only, the security headers, and the JSON body limit.
    const all = full.app.routes.filter((r) => r.method === 'ALL').map((r) => r.path);
    expect(all).toEqual(['/*', '/*', '/*']);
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
      await expectCode(await send(off.app, 'GET', '/v1/demo'), 404, 'not_found');
    } finally {
      off.scan.close();
    }
  });
});

describe('group create', () => {
  it('needs a well-formed new token', async () => {
    for (const headers of [{}, bearer('short'), { authorization: `Basic ${newGroupToken()}` }]) {
      await expectCode(await hit(full, 'POST /v1/groups', '', headers), 400, 'invalid_token');
    }
  });

  it('is closed when only the operator creates groups', async () => {
    const closed = makeApp(t, PERMISSIVE_TEST_LIMITS, {
      config: { maxBodyBytes: 1_048_576, version: 'test', groupCreation: 'operator' },
    });
    const res = await send(closed, 'POST', '/v1/groups', bearer(newGroupToken()), {});
    await expectCode(res, 403, 'group_creation_closed');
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

  it('let the right token, grant, and session past the gate', async () => {
    const grant = await setFirstPin(full.app, g);
    const a = await createAccount(full.app);
    const headers = { ...bearer(g.token), 'x-pin-grant': grant, 'x-account-session': a.session };
    for (const key of GROUP_ROUTES) {
      const code = await codeOf(await hit(full, key, g.id, headers));
      expect({ key, passed: !GATE_CODES.includes(code ?? '') }).toEqual({ key, passed: true });
    }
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
      await expectCode(await hit(full, key, g.id, bearer(g.token)), 400, 'invalid_request');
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
        await expectCode(res, 401, 'session_invalid');
      }
    }
  });
});

describe('account routes', () => {
  const ACCOUNT_ROUTES = [...routesOf('account-session'), ...routesOf('account-any-session')];

  it('let a signed-in session past the gate', async () => {
    for (const key of ACCOUNT_ROUTES) {
      // A new account each time: sign-out and delete end the session.
      const a = await createAccount(full.app);
      const code = await codeOf(await hit(full, key, '', { 'x-account-session': a.session }));
      expect({ key, passed: !GATE_CODES.includes(code ?? '') }).toEqual({ key, passed: true });
    }
  });

  it('refuse a missing, unknown, or malformed session', async () => {
    for (const key of ACCOUNT_ROUTES) {
      for (const session of [undefined, newGroupToken(), 'x', '']) {
        const headers: Record<string, string> =
          session === undefined ? {} : { 'x-account-session': session };
        await expectCode(await hit(full, key, '', headers), 401, 'session_invalid');
      }
    }
  });

  it('do not take a group token as a session', async () => {
    const g = await createGroup(full.app);
    for (const key of ACCOUNT_ROUTES) {
      await expectCode(await hit(full, key, '', bearer(g.token)), 401, 'session_invalid');
    }
  });

  it('a link-only session opens only the routes for any session', async () => {
    const a = await createAccount(full.app);
    await applySsoOnly(t.db, '2100-01-01');
    const ssoOnly = fullApp(t, {}, true);
    try {
      const headers = { 'x-account-session': a.session };
      for (const key of routesOf('account-session')) {
        await expectCode(await hit(ssoOnly, key, '', headers), 403, 'sso_only');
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
    await expectCode(res, 404, 'not_found');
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
    await expectCode(await link(b.session, 'unlink'), 404, 'not_found');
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
      const withBody = ROUTES.filter((r) => r.method !== 'GET' && r.body !== 'raw').map(keyOf);
      expect(
        ROUTES.filter((r) => r.body === 'raw')
          .map(keyOf)
          .sort(),
      ).toEqual(RAW_BODY.sort());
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
