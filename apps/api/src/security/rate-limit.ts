import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { GroupAuthEnv } from '../auth/group-auth';
import type { LimitsConfig, RateBudget } from '../config';
import { errorBody } from '../http/errors';

/** Error code of every 429 response. */
export const RATE_LIMITED_CODE = 'rate_limited';

/** Result of a take: allowed, or the seconds until the next request fits. */
export interface TakeResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** One token bucket for each key, kept in memory only. */
export interface RateLimiter {
  /** Uses one token. Not allowed when the bucket is empty. */
  take(key: string): TakeResult;
  /** Reads the bucket without using a token. */
  check(key: string): TakeResult;
  /** Number of keys tracked now. Never above the cap. */
  size(): number;
}

/** Settings of one limiter. `now` is for tests; it returns milliseconds. */
export interface RateLimiterOptions {
  budget: RateBudget;
  maxKeys: number;
  now?: () => number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/**
 * Token bucket with capacity `budget.max` that refills evenly over `budget.windowSeconds`.
 * Keys live only in this Map. A bucket that has refilled to full is the same as no bucket, so it
 * is dropped. At the key cap the least recently used key goes first. Nothing is logged or written.
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { budget, maxKeys } = options;
  const now = options.now ?? (() => Date.now());
  const capacity = budget.max;
  const perMs = budget.max / (budget.windowSeconds * 1000);
  const buckets = new Map<string, Bucket>();

  function refilled(b: Bucket, t: number): number {
    return Math.min(capacity, b.tokens + Math.max(0, t - b.at) * perMs);
  }

  function sweep(t: number): void {
    for (const [k, b] of buckets) {
      if (refilled(b, t) >= capacity) buckets.delete(k);
    }
  }

  function read(key: string, t: number): number {
    const b = buckets.get(key);
    return b === undefined ? capacity : refilled(b, t);
  }

  function verdict(tokens: number): TakeResult {
    if (tokens >= 1) return { allowed: true, retryAfterSeconds: 0 };
    const seconds = Math.ceil((1 - tokens) / perMs / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(1, seconds) };
  }

  return {
    check: (key) => verdict(read(key, now())),
    take(key) {
      const t = now();
      const tokens = read(key, t);
      const result = verdict(tokens);
      if (!result.allowed) return result;
      buckets.delete(key); // re-insert so the Map order is least recently used first
      if (buckets.size >= maxKeys) {
        sweep(t);
        while (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next();
          if (oldest.done === true) break;
          buckets.delete(oldest.value);
        }
      }
      buckets.set(key, { tokens: tokens - 1, at: t });
      return result;
    },
    size: () => buckets.size,
  };
}

/** Expands an IPv6 address to its first 64 bits, so one home network is one key. */
function ipv6Prefix(ip: string): string {
  const [head = '', tail = ''] = ip.split('::');
  const a = head === '' ? [] : head.split(':');
  const b = tail === '' ? [] : tail.split(':');
  const missing = ip.includes('::') ? 8 - a.length - b.length : 0;
  const groups = [...a, ...Array<string>(Math.max(0, missing)).fill('0'), ...b];
  return `${groups
    .slice(0, 4)
    .map((g) => g.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

/** Turns an address into a rate-limit key: IPv4 as is, IPv6 as its /64, mapped IPv4 as IPv4. */
export function normalizeIp(raw: string): string | null {
  const ip = raw.trim().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1] !== undefined && isIP(mapped[1]) === 4) return mapped[1];
  const kind = isIP(ip);
  if (kind === 4) return ip;
  if (kind === 6) return ipv6Prefix(ip.split('%')[0] ?? ip);
  return null;
}

/** Key used when no address is known (in-process tests). All such requests share one budget. */
export const UNKNOWN_IP_KEY = 'unknown';

type NodeEnv = { incoming?: { socket?: { remoteAddress?: string } } };

/**
 * Client IP key of a request. With `trustProxy` it is the last `X-Forwarded-For` entry, which the
 * trusted proxy appended itself; otherwise, or when that header is absent or bad, it is the
 * socket address. The value is used as a map key only, never logged or stored elsewhere.
 */
export function clientIpKey(c: Context, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = c.req.header('x-forwarded-for');
    const last = forwarded?.split(',').at(-1);
    const ip = last === undefined ? null : normalizeIp(last);
    if (ip !== null) return ip;
  }
  const socket = (c.env as NodeEnv | undefined)?.incoming?.socket?.remoteAddress;
  const ip = socket === undefined ? null : normalizeIp(socket);
  return ip ?? UNKNOWN_IP_KEY;
}

/** The 429 response with the uniform error body and a `Retry-After` header in whole seconds. */
export function tooManyRequests(c: Context, retryAfterSeconds: number): Response {
  c.header('Retry-After', String(Math.max(1, Math.ceil(retryAfterSeconds))));
  return c.json(errorBody(RATE_LIMITED_CODE, 'Too many requests. Try again later.'), 429);
}

/** Options of `createRateLimits`. */
export interface RateLimitsOptions {
  limits: LimitsConfig['rate'];
  trustProxy: boolean;
  now?: () => number;
}

/** Middleware set for the API. Build once for each app, so the counters are per process. */
export interface RateLimits {
  /** Strict per-IP budget for `POST /groups`. */
  groupCreate: MiddlewareHandler;
  /**
   * Blocks an IP whose failed auth budget is spent, and counts every 401 the inner handlers
   * return. Keyed by IP only, so a new token for each guess gains nothing.
   */
  authFailure: MiddlewareHandler;
  /** Push budgets for the authenticated group and the IP. Mount after `groupAuth`. */
  push: MiddlewareHandler<GroupAuthEnv>;
  /** Pull budgets for the authenticated group and the IP. Mount after `groupAuth`. */
  pull: MiddlewareHandler<GroupAuthEnv>;
}

/** Builds the rate limit middleware from the limits file. */
export function createRateLimits(options: RateLimitsOptions): RateLimits {
  const { limits, trustProxy } = options;
  const make = (budget: RateBudget) =>
    createRateLimiter({ budget, maxKeys: limits.maxTrackedKeys, now: options.now });
  const create = make(limits.groupCreate);
  const authFail = make(limits.authFailure);
  const pushGroup = make(limits.pushPerGroup);
  const pushIp = make(limits.pushPerIp);
  const pullGroup = make(limits.pullPerGroup);
  const pullIp = make(limits.pullPerIp);

  const both = (byGroup: RateLimiter, byIp: RateLimiter) =>
    createMiddleware<GroupAuthEnv>(async (c, next) => {
      const g = byGroup.take(c.get('group').id);
      if (!g.allowed) return tooManyRequests(c, g.retryAfterSeconds);
      const i = byIp.take(clientIpKey(c, trustProxy));
      if (!i.allowed) return tooManyRequests(c, i.retryAfterSeconds);
      await next();
    });

  return {
    groupCreate: createMiddleware(async (c, next) => {
      const r = create.take(clientIpKey(c, trustProxy));
      if (!r.allowed) return tooManyRequests(c, r.retryAfterSeconds);
      await next();
    }),
    authFailure: createMiddleware(async (c, next) => {
      const key = clientIpKey(c, trustProxy);
      const before = authFail.check(key);
      if (!before.allowed) return tooManyRequests(c, before.retryAfterSeconds);
      await next();
      // An empty bucket refuses and stays empty, so a 401 with no token left changes nothing.
      if (c.res.status === 401) authFail.take(key);
    }),
    push: both(pushGroup, pushIp),
    pull: both(pullGroup, pullIp),
  };
}
