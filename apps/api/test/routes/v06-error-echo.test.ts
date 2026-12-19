import { beforeEach, describe, expect, it } from 'vitest';
import { HTTPException } from 'hono/http-exception';
import { openTestDb, type TestDb } from '../db/helpers';
import { createGroup, makeApp, socket } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';

/** Error answers hold fixed texts from the schema, never text that the request sent. */

let t: TestDb;
beforeEach(async () => {
  t = await openTestDb();
});

describe('validation errors', () => {
  it('do not quote an unknown key of the body', async () => {
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS);
    const g = await createGroup(app);
    const key = 'probe<script>alert(1)</script>';

    const res = await app.request(
      `/v1/groups/${g.id}/delete`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${g.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ confirm_name: 'Flat 3', [key]: 1 }),
      },
      socket('198.51.100.40'),
    );

    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).not.toContain('probe');
    expect(JSON.parse(text)).toEqual({
      error: {
        code: 'invalid_request',
        message: 'Request body is invalid.',
        issues: [{ path: [], message: 'Unrecognized key' }],
      },
    });
  });
});

describe('framework errors', () => {
  const failing = (status: 400 | 500 | 503) => {
    const errors: Error[] = [];
    const app = makeApp(t, PERMISSIVE_TEST_LIMITS, { onUnhandledError: (e) => errors.push(e) });
    app.get('/v1/test-only/fail', () => {
      throw new HTTPException(status, { message: 'Cannot clone request: internal detail' });
    });
    return { app, errors };
  };

  it('answer a server error of the framework with the generic 500, and report it', async () => {
    for (const status of [500, 503] as const) {
      const { app, errors } = failing(status);

      const res = await app.request('/v1/test-only/fail');

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({
        error: { code: 'internal_error', message: 'Internal server error.' },
      });
      expect(errors).toHaveLength(1);
    }
  });

  it('keep the status and fixed text of a client error of the framework', async () => {
    const { app, errors } = failing(400);

    const res = await app.request('/v1/test-only/fail');

    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('http_error');
    expect(errors).toEqual([]);
  });
});
