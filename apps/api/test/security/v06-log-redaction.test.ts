import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newGroupToken } from '../../src/auth/token';
import { makeLog } from '../../src/log';
import { logUnhandledError } from '../../src/security/safe-error';
import { createFoldingStateLoader, type GroupStateLoader } from '../../src/sync/state-loader';
import { memberAdded, openTestDb, type TestDb } from '../db/helpers';
import { createGroup } from './helpers';
import {
  bearer,
  createAccount,
  DEVICE,
  fullApp,
  PIN,
  send,
  setFirstPin,
  type FullApp,
} from '../routes/v06-app-fixture';

/**
 * No secret reaches a log line (0.6 goal 3). Real requests carry a token, PIN grants, a PIN, an
 * account session, a recovery code, and device codes, and one of them fails with an error whose
 * message holds the token. The app logs through `logUnhandledError`, as `main.ts` wires it.
 */

let t: TestDb;
let full: FullApp;
let lines: string[];
let console_: string[];
let failLoads: boolean;
let restore: (() => void)[];

/** A folding loader that throws an error holding `secret` while `failLoads` is set. */
function leakyLoader(secret: () => string): GroupStateLoader {
  const real = createFoldingStateLoader();
  return {
    load: (tx, groupId, headSeq) =>
      failLoads
        ? Promise.reject(new Error(`load failed for ${secret()} in ${groupId}`))
        : real.load(tx, groupId, headSeq),
    remember: (groupId, loaded) => real.remember(groupId, loaded),
  };
}

beforeEach(async () => {
  t = await openTestDb();
  lines = [];
  console_ = [];
  failLoads = false;
  restore = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => {
    const spy = vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
      console_.push(args.map(String).join(' '));
    });
    return () => spy.mockRestore();
  });
});

afterEach(() => {
  full.scan.close();
  for (const r of restore) r();
});

describe('log redaction', () => {
  it('keeps every token, grant, PIN, session, and code out of the log and the answers', async () => {
    let currentToken = '';
    const log = makeLog('debug', (line) => lines.push(line));
    full = fullApp(t, {
      stateLoader: leakyLoader(() => currentToken),
      onUnhandledError: logUnhandledError(log),
    });
    const { app } = full;
    const answers: string[] = [];
    const keep = async (res: Response) => {
      answers.push(await res.text(), JSON.stringify([...res.headers]));
      return res;
    };

    const g = await createGroup(app);
    currentToken = g.token;
    const grant = await setFirstPin(app, g);
    const secondGrant = newGroupToken();
    const withGrant = { ...bearer(g.token), 'x-pin-grant': grant };
    await keep(
      await send(app, 'POST', `/v1/groups/${g.id}/unlock`, bearer(g.token), {
        pin: '000000',
        grant: secondGrant,
        device_id: DEVICE,
      }),
    );
    await keep(
      await send(app, 'POST', `/v1/groups/${g.id}/unlock`, bearer(g.token), {
        pin: PIN,
        grant: secondGrant,
        device_id: DEVICE,
      }),
    );
    await keep(await send(app, 'GET', `/v1/groups/${g.id}/events`, withGrant));

    const account = await createAccount(app);
    const session = { 'x-account-session': account.session };
    await keep(await send(app, 'GET', `/v1/groups/${g.id}`, { ...withGrant, ...session }));
    await keep(await send(app, 'GET', '/v1/accounts/me', session));
    const recovery = 'ABCDEFGHJKMNPQRSTVWXYZ012';
    const recovered = await keep(
      await send(
        app,
        'POST',
        '/v1/accounts/recover',
        {},
        {
          recovery_code: recovery,
          new_recovery_code: recovery,
          session: newGroupToken(),
        },
      ),
    );
    expect(recovered.status).toBe(403);
    const code = 'K7M2Q9XZ';
    const secret = newGroupToken();
    const started = await keep(
      await send(app, 'POST', '/v1/accounts/device-code', {}, { code, secret, label: 'Laptop' }),
    );
    expect(started.status).toBe(200);
    const claimed = await keep(
      await send(
        app,
        'POST',
        '/v1/accounts/device-code/claim',
        {},
        {
          code,
          secret: newGroupToken(),
          session: newGroupToken(),
        },
      ),
    );
    expect(claimed.status).toBe(403);

    // A push whose state load fails: the error message holds the token.
    failLoads = true;
    const failed = await keep(
      await send(app, 'POST', `/v1/groups/${g.id}/events`, withGrant, {
        events: [memberAdded(g.id, 'Ben')],
      }),
    );
    expect(failed.status).toBe(500);

    expect(lines).toEqual([JSON.stringify({ level: 'error', msg: 'unhandled error: Error' })]);
    const text = [...lines, ...console_, ...answers].join('\n');
    const secrets = [g.token, grant, secondGrant, PIN, account.session, recovery, code, secret];
    for (const s of secrets) expect(text).not.toContain(s);
  });
});
