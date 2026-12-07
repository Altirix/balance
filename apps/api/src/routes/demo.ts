import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { DemoInfo, DemoResponse } from '@balance/schema';
import type { LimitsConfig } from '../config';
import type { Database } from '../db/client';
import { readCurrentDemo, resetDemoGroup, type CurrentDemo } from '../demo/reset';
import { errorBody } from '../http/errors';
import type { RateLimits } from '../security/rate-limit';
import type { GroupStateLoader } from '../sync/state-loader';

/** Path of the demo link, under the API prefix. */
export const DEMO_PATH = '/demo';

/** The demo group switch of a running app (D36). */
export interface DemoSwitch {
  /** True while the server offers the demo group (`DEMO_GROUP=on`). */
  enabled: () => boolean;
}

/** The demo facts that a member's device gets with the group metadata. */
export function demoInfo(demo: CurrentDemo, resetHours: number): DemoInfo {
  return { resets_at: demo.nextResetAt.toISOString(), reset_hours: resetHours };
}

const notFound = (c: Context): Response => c.json(errorBody('not_found', 'Route not found.'), 404);

/**
 * `GET /demo` (D36): the link of the current demo group, for the "Try the demo" entry of the start
 * page. No token: the demo group is public. A per IP budget (`ratesPerIp`), like the other public
 * reads. The first call after the switch is turned on makes the demo group (`resetDemoGroup` with
 * `missing`, safe against racing callers). With the switch off the route answers 404, like any
 * unknown path.
 */
export function demoRoutes(
  db: Database,
  loader: GroupStateLoader,
  limits: Pick<LimitsConfig, 'quota' | 'demo'>,
  rate: Pick<RateLimits, 'rates'>,
  demo: DemoSwitch,
): Hono {
  const routes = new Hono();
  const guard = createMiddleware(async (c, next) => {
    if (!demo.enabled()) return notFound(c);
    await next();
  });
  routes.get(DEMO_PATH, guard, rate.rates, async (c) => {
    const current =
      (await readCurrentDemo(db)) ?? (await resetDemoGroup({ db, loader, limits }, 'missing')).demo;
    const body: DemoResponse = {
      group_id: current.groupId as DemoResponse['group_id'],
      token: current.token,
      ...demoInfo(current, limits.demo.resetHours),
    };
    return c.json(body);
  });
  return routes;
}
