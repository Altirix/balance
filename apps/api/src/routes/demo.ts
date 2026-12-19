import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { GroupId, type DemoInfo, type DemoResponse } from '@balance/schema';
import type { LimitsConfig } from '../config';
import type { Database } from '../db/client';
import { readCurrentDemo, resetDemoGroup, type CurrentDemo } from '../demo/reset';
import { routeNotFound } from '../http/errors';
import type { RateLimits } from '../security/rate-limit';
import { declareAccess } from '../auth/access';
import type { GroupStateLoader } from '../sync/state-loader';

const DEMO_PATH = '/demo';

/** The demo group switch of a running app (D36). */
export interface DemoSwitch {
  /** True while the server offers the demo group (`DEMO_GROUP=on`). */
  enabled: () => boolean;
}

/** The demo facts that a member's device gets with the group metadata. */
export function demoInfo(demo: CurrentDemo, resetHours: number): DemoInfo {
  return { resets_at: demo.nextResetAt.toISOString(), reset_hours: resetHours };
}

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
    if (!demo.enabled()) return routeNotFound(c);
    await next();
  });
  routes.get(DEMO_PATH, declareAccess('demo', guard), rate.rates, async (c) => {
    const current =
      (await readCurrentDemo(db)) ?? (await resetDemoGroup({ db, loader, limits }, 'missing')).demo;
    const body: DemoResponse = {
      group_id: GroupId.parse(current.groupId),
      token: current.token,
      ...demoInfo(current, limits.demo.resetHours),
    };
    return c.json(body);
  });
  return routes;
}
