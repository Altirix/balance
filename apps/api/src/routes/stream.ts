import { Hono } from 'hono';
import { groupAuth, unauthorized, type GroupAuthEnv } from '../auth/group-auth';
import type { RateBudget } from '../config';
import type { Database } from '../db/client';
import {
  clientIpKey,
  createRateLimiter,
  tooManyRequests,
  type RateLimits,
} from '../security/rate-limit';
import { scanIpKey } from '../scan/ip-key';
import type { StreamHub } from '../sync/stream-hub';

/** Path of the live update stream of one group, under the API prefix (D08). */
export const STREAM_PATH = '/groups/:id/stream';

/** Content type of the stream. */
export const EVENT_STREAM_TYPE = 'text/event-stream; charset=utf-8';

/** Options of `streamRoutes`. */
export interface StreamRoutesOptions {
  /** Proxy hops in front of the API, for the client IP key. */
  trustedProxyHops: number;
  /** Stream opens for each client IP. Its own bucket: it never uses the pull budget (F3). */
  openPerIp: RateBudget;
  /** Most keys the open budget tracks. */
  maxTrackedKeys: number;
  /** Retry-After of a 429 for a full stream cap. */
  busyRetrySeconds: number;
  now?: () => number;
}

/**
 * `GET /groups/:id/stream`: Server-Sent Events of one group (D08, M3-06), behind `groupAuth`.
 * The token comes only from `Authorization` and the grant only from `X-Pin-Grant`, never from the
 * URL, so the client reads the stream with `fetch`, not `EventSource`.
 *
 * | Block | When |
 * |---|---|
 * | `retry: <ms>` and `event: ready` with `heartbeat_seconds` | First |
 * | `event: head` with `{"seq": n}` | First, then each time the head moves |
 * | `:` comment | Every heartbeat |
 *
 * The stream never carries event data: the device pulls from its own cursor. Over the open
 * budget or a stream cap the answer is 429 with `Retry-After`; pulls are not affected. The open
 * budget keys IPv6 by `/64`; the stream caps key it by `/56` (`scanIpKey`, S7).
 */
export function streamRoutes(
  db: Database,
  hub: StreamHub,
  limits: Pick<RateLimits, 'chargeAuthFailure'>,
  options: StreamRoutesOptions,
): Hono<GroupAuthEnv> {
  const routes = new Hono<GroupAuthEnv>();
  const opens = createRateLimiter({
    budget: options.openPerIp,
    maxKeys: options.maxTrackedKeys,
    now: options.now,
  });
  routes.use(STREAM_PATH, groupAuth(db, limits));

  routes.get(STREAM_PATH, (c) => {
    const group = c.get('group');
    if (c.req.param('id') !== group.id) return unauthorized(c);
    const ipKey = clientIpKey(c, options.trustedProxyHops);
    const budget = opens.take(ipKey);
    if (!budget.allowed) return tooManyRequests(c, budget.retryAfterSeconds);
    const { tokenHash, grantHash } = c.get('credentials');
    const opened = hub.open({
      groupId: group.id,
      // The stream caps key IPv6 by its /56, like the scan budgets: a home line with a /56 or more
      // would otherwise hold 256 or more keys and could fill a group alone (S7).
      ipKey: scanIpKey(ipKey),
      credentials: { tokenHash, grantHash },
      headSeq: group.headSeq,
      signal: c.req.raw.signal,
    });
    if (!opened.ok) {
      // A full process or a shutdown is not the client's fault: give the open token back. A full
      // group or IP cap keeps it used, so a client that retries at once spends its own budget and
      // cannot cause a token lookup for each try without a limit (S8).
      if (opened.reason === 'instance' || opened.reason === 'closing') opens.refund(ipKey);
      return tooManyRequests(c, options.busyRetrySeconds);
    }
    c.header('Content-Type', EVENT_STREAM_TYPE);
    // `no-transform` keeps proxies from compressing (and so buffering) the stream.
    c.header('Cache-Control', 'no-store, no-transform');
    c.header('X-Accel-Buffering', 'no');
    return c.body(opened.body, 200);
  });

  return routes;
}
