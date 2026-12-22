import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newId } from '@balance/schema';
import type { LimitsConfig } from '../../src/config';
import { ROUTES } from '../../src/routes/table';
import { openTestDb, type TestDb } from '../db/helpers';
import { createGroup } from '../security/helpers';
import { PERMISSIVE_TEST_LIMITS } from '../security/limits';
import { bearer, createAccount, fullApp, send, type FullApp } from './v06-app-fixture';

/**
 * Every route has a request budget. The route table gives the routes, so a new route without one
 * fails here.
 */

const BUDGET = 3;

/** Routes that answer from memory, with the reason that they need no budget. */
const FREE: Record<string, string> = {
  'GET /healthz': 'the container health check calls it, and it reads nothing of a group',
  'GET /instance': 'the app asks at every start, and the answer is fixed at startup',
};

/** The same limits with every request budget at `BUDGET`. */
function tight(limits: unknown): unknown {
  if (typeof limits !== 'object' || limits === null) return limits;
  if ('windowSeconds' in limits) return { max: BUDGET, windowSeconds: 3600 };
  return Object.fromEntries(Object.entries(limits).map(([key, value]) => [key, tight(value)]));
}
const LIMITS = tight(PERMISSIVE_TEST_LIMITS) as LimitsConfig;

let t: TestDb;
let open: FullApp[];

function appWith(limits?: LimitsConfig): FullApp {
  const full = fullApp(t, limits === undefined ? {} : { limits });
  open.push(full);
  return full;
}

beforeEach(async () => {
  t = await openTestDb();
  open = [];
}, 60_000);

afterEach(async () => {
  await Promise.all(open.map((full) => full.scan.close()));
});

describe('request budgets', () => {
  it('has one on every route', async () => {
    const setup = appWith().app;
    const group = await createGroup(setup);
    const without: string[] = [];

    for (const route of ROUTES) {
      const { session } = await createAccount(setup);
      const { app } = appWith(LIMITS);
      const path = `/v1${route.path.replace(':id', group.id).replace(/:\w+/g, () => newId())}`;
      const headers = { ...bearer(group.token), 'x-account-session': session };
      const statuses: number[] = [];
      for (let call = 0; call < 2 * BUDGET; call++) {
        const res = await send(
          app,
          route.method,
          path,
          headers,
          route.method === 'GET' ? undefined : {},
        );
        statuses.push(res.status);
        await res.body?.cancel();
      }
      if (!statuses.includes(429)) without.push(`${route.method} ${route.path}`);
    }

    expect(without).toEqual(Object.keys(FREE));
  });
});
