import { randomInt } from 'node:crypto';
import {
  AccountResponse,
  PasskeyOptionsResponse,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_LENGTH,
} from '@balance/schema';
import type { Hono } from 'hono';
import { expect } from 'vitest';
import { ssoSetup } from '../../src/accounts/sso/setup';
import type { AppDeps } from '../../src/app';
import { newGroupToken } from '../../src/auth/token';
import { readerFromAnswers, ScanRuntimeError } from '../../src/scan/provider';
import { createScanService, type ScanService } from '../../src/scan/service';
import { createMemoryStorage } from '../../src/storage/memory';
import { FakePasskey } from '../accounts/fake-passkey';
import type { TestDb } from '../db/helpers';
import { makeApp, socket, type Group } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

/*
 * An app with every optional route turned on (attachments, scan, accounts, SSO, demo), for the
 * route inventory and the boundary tests of 0.6. Nothing in it reaches the network: the SSO
 * client and the scan runtime are fakes that always fail.
 */

export const IP = '198.51.100.20';
export const ORIGIN = 'https://balance.example.org';
const RP_ID = 'balance.example.org';
export const PIN = '482916';
export const DEVICE = 'device-a-0001';

/** The SSO client of the fixture: the provider is never reached. */
const offlineSso = {
  start: () => Promise.reject(new Error('offline')),
  finish: () => Promise.reject(new Error('offline')),
};

export interface FullApp {
  app: Hono;
  scan: ScanService;
}

/** Builds the app with every route on. Close `scan` after the test. */
export function fullApp(t: TestDb, extra: Partial<AppDeps> = {}, ssoOnly = false): FullApp {
  const scan = createScanService({
    reader: readerFromAnswers({
      maxPhotos: 1,
      infer: () => Promise.reject(new ScanRuntimeError('runtime_unavailable')),
    }),
    provider: 'test',
    settings: { timeoutMs: 1_000, concurrency: 1, queueLength: 1 },
    limits: PERMISSIVE_TEST_LIMITS.scan,
    maxTrackedKeys: 100,
  });
  const ssoConfig = {
    issuer: 'https://idp.example.org',
    clientId: 'balance',
    clientSecret: 'secret',
    name: 'Kanidm',
    only: ssoOnly,
    allowedGroups: [],
    sessionDays: 30,
    allowHttp: false,
  };
  const app = makeApp(t, PERMISSIVE_TEST_LIMITS, {
    storage: createMemoryStorage(),
    scan,
    passkey: { origin: ORIGIN, rpId: RP_ID },
    sso: ssoSetup(ssoConfig, ORIGIN, offlineSso),
    demo: { enabled: () => true },
    ...extra,
  });
  return { app, scan };
}

/** Sends one request from the fixture IP. A body is sent as JSON. */
export function send(
  app: Hono,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: unknown,
): Promise<Response> {
  const init: RequestInit = { method, headers: { ...headers } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)['content-type'] = 'application/json';
  }
  return app.request(path, init, socket(IP));
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Expects an error answer with this status and code. */
export async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect({
    status: res.status,
    code: ((await res.json()) as { error?: { code?: string } }).error?.code,
  }).toEqual({ status, code });
}

/** Sets the first PIN of a group. Returns the grant of the device that set it. */
export async function setFirstPin(app: Hono, g: Group): Promise<string> {
  const grant = newGroupToken();
  const res = await send(app, 'POST', `/v1/groups/${g.id}/pin`, bearer(g.token), {
    current_pin: null,
    new_pin: PIN,
    grant,
    device_id: DEVICE,
  });
  expect(res.status).toBe(200);
  return grant;
}

/** A signed-in account: its ID, passkey and session. */
export interface Account {
  accountId: string;
  passkey: FakePasskey;
  session: string;
}

const recoveryCode = () =>
  Array.from(
    { length: RECOVERY_CODE_LENGTH },
    () => RECOVERY_CODE_ALPHABET[randomInt(RECOVERY_CODE_ALPHABET.length)],
  ).join('');

/** Creates an account with a fake passkey through the API. */
export async function createAccount(app: Hono): Promise<Account> {
  const passkey = new FakePasskey({ origin: ORIGIN, rpId: RP_ID });
  const optionsRes = await send(app, 'POST', '/v1/accounts/options/create', {}, { name: 'Ana' });
  expect(optionsRes.status).toBe(200);
  const opts = PasskeyOptionsResponse.parse(await optionsRes.json());
  const session = newGroupToken();
  const res = await send(
    app,
    'POST',
    '/v1/accounts',
    {},
    {
      challenge_id: opts.challenge_id,
      answer: passkey.register(opts.options),
      label: 'Phone',
      session,
      recovery_code: recoveryCode(),
    },
  );
  expect(res.status).toBe(200);
  return { accountId: AccountResponse.parse(await res.json()).account_id, passkey, session };
}
