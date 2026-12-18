import { beforeEach, describe, expect, it } from 'vitest';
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
