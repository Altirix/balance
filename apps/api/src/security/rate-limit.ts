import { isRecord } from '@balance/core';
import { isIP } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { GroupAuthEnv } from '../auth/group-auth';
import type { LimitsConfig, RateBudget } from '../config';
import { errorBody } from '../http/errors';
import { createWorkGate } from './work-gate';

const RATE_LIMITED_CODE = 'rate_limited';

/** Result of a take: allowed, or the seconds until the next request fits. */
export interface TakeResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  /** Uses `cost` tokens (default 1). Not allowed when the bucket holds fewer. */
  take(key: string, cost?: number): TakeResult;
  /** Reads the bucket without using a token: would a take of `cost` tokens pass? */
  check(key: string, cost?: number): TakeResult;
  /** Gives `cost` tokens back (default 1), up to the capacity. For work that did not count. */
  refund(key: string, cost?: number): void;
  /** Fills the bucket of a key again (forgets it). */
  reset(key: string): void;
  /** Number of keys tracked now. Never above the cap. */
  size(): number;
}

/** Settings of one limiter. `now` is for tests; it returns milliseconds. */
export interface RateLimiterOptions {
  budget: RateBudget;
  maxKeys: number;
  /**
   * At the key cap, refuse a new key instead of dropping the least recently used one (PIN review, R3).
   * A bucket that is still in use is then never forgotten, so filling the map cannot refill it.
   * For budgets that guard secrets (the PIN budgets). Default false.
   */
  failClosed?: boolean;
  now?: () => number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/**
 * Token bucket with capacity `budget.max` that refills evenly over `budget.windowSeconds`.
 * Keys live only in this Map. A bucket that has refilled to full is the same as no bucket, so it
 * is dropped. At the key cap full buckets go first; then the least recently used key goes, or,
 * with `failClosed`, a new key is refused until some bucket is full again. Nothing is logged or
 * written.
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { budget, maxKeys } = options;
  const failClosed = options.failClosed ?? false;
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

  function verdict(tokens: number, cost: number): TakeResult {
    if (tokens >= cost) return { allowed: true, retryAfterSeconds: 0 };
    // A cost above the capacity never fits: the caller must refuse such a request on its own.
    const wanted = Math.min(cost, capacity);
    const seconds = Math.ceil((wanted - tokens) / perMs / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(1, seconds) };
  }

  /**
   * Fail closed only: null when a new key fits, else the refusal. The wait is until the bucket
   * that refills first is full, so it can be dropped.
   */
  function noRoom(key: string, t: number): TakeResult | null {
    if (!failClosed || buckets.has(key) || buckets.size < maxKeys) return null;
    sweep(t);
    if (buckets.size < maxKeys) return null;
    let soonest = Number.POSITIVE_INFINITY;
    for (const b of buckets.values()) soonest = Math.min(soonest, capacity - refilled(b, t));
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(soonest / perMs / 1000)) };
  }

  return {
    check(key, cost = 1) {
      const t = now();
      return noRoom(key, t) ?? verdict(read(key, t), cost);
    },
    take(key, cost = 1) {
      const t = now();
      const full = noRoom(key, t);
      if (full !== null) return full;
      const tokens = read(key, t);
      const result = verdict(tokens, cost);
      if (!result.allowed) return result;
      buckets.delete(key); // re-insert so the Map order is least recently used first
      if (buckets.size >= maxKeys) {
        sweep(t);
        // Fail closed never gets here: `noRoom` refused a new key, and a known key was deleted.
        while (buckets.size >= maxKeys) {
          const oldest = buckets.keys().next();
          if (oldest.done === true) break;
          buckets.delete(oldest.value);
        }
      }
      buckets.set(key, { tokens: tokens - cost, at: t });
      return result;
    },
    refund(key, cost = 1) {
      const b = buckets.get(key);
      if (b === undefined) return;
      const t = now();
      const tokens = Math.min(capacity, refilled(b, t) + cost);
      if (tokens >= capacity) buckets.delete(key);
      else buckets.set(key, { tokens, at: t });
    },
    reset(key) {
      buckets.delete(key);
    },
    size: () => buckets.size,
  };
}

/** One bucket to use: a limiter, the key in it, and the tokens to take (default 1). */
export type BucketRef = readonly [limiter: RateLimiter, key: string, cost?: number];

/**
 * Takes the tokens from each bucket (one, or the cost of the entry), or from none. The checks and the takes run in one
 * synchronous step, so no other request can run between them (F16). The first empty bucket, in
 * the given order, decides the refusal. Put the cheapest to abuse first (the IP), so a refused
 * request never uses a token of a bucket that others share (the group).
 */
export function takeAll(buckets: readonly BucketRef[]): TakeResult {
  for (const [limiter, key, cost] of buckets) {
    const r = limiter.check(key, cost);
    if (!r.allowed) return r;
  }
  for (const [limiter, key, cost] of buckets) limiter.take(key, cost);
  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Expands an IPv6 address to its first 56 bits, so one customer line is one key (Fable review,
 * A5). A home line or a hoster often gets a /56 or a /48; a /64 key would give it 256 or more
 * budgets, and enough keys to push its own spent buckets out of a limiter.
 */
function ipv6Prefix(ip: string): string {
  const [head = '', tail = ''] = ip.split('::');
  const a = head === '' ? [] : head.split(':');
  const b = tail === '' ? [] : tail.split(':');
  const missing = ip.includes('::') ? 8 - a.length - b.length : 0;
  const groups = [...a, ...Array<string>(Math.max(0, missing)).fill('0'), ...b];
  const [g1 = 0, g2 = 0, g3 = 0, g4 = 0] = groups.map((g) => Number.parseInt(g, 16) || 0);
  return `${[g1, g2, g3, g4 & 0xff00].map((g) => g.toString(16)).join(':')}::/56`;
}

/**
 * Turns an address into the client key of every IP budget and cap: IPv4 as is, IPv6 as its /56,
 * mapped IPv4 as IPv4.
 */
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
const UNKNOWN_IP_KEY = 'unknown';

/** The socket address of the Node server request in the Hono env, when there is one. */
function socketAddress(env: unknown): string | undefined {
  const incoming = isRecord(env) ? env.incoming : undefined;
  const socket = isRecord(incoming) ? incoming.socket : undefined;
  const address = isRecord(socket) ? socket.remoteAddress : undefined;
  return typeof address === 'string' ? address : undefined;
}

/**
 * Client IP key of a request. Every trusted proxy appends the address of its peer to
 * `X-Forwarded-For`, so with `trustedProxyHops` = N the client is the Nth entry from the right.
 * Entries further left were written by the client and are never used. With 0 hops, or when the
 * header has fewer entries than hops or the entry is not an IP address, the socket address is
 * used. The value is used as a map key only, never logged or stored elsewhere.
 */
export function clientIpKey(c: Context, trustedProxyHops: number): string {
  if (trustedProxyHops > 0) {
    const entries = c.req.header('x-forwarded-for')?.split(',');
    const entry = entries === undefined ? undefined : entries[entries.length - trustedProxyHops];
    const ip = entry === undefined ? null : normalizeIp(entry);
    if (ip !== null) return ip;
  }
  const socket = socketAddress(c.env);
  const ip = socket === undefined ? null : normalizeIp(socket);
  return ip ?? UNKNOWN_IP_KEY;
}

/** The 429 response with the uniform error body and a `Retry-After` header in whole seconds. */
export function tooManyRequests(c: Context, retryAfterSeconds: number): Response {
  c.header('Retry-After', String(Math.max(1, Math.ceil(retryAfterSeconds))));
  return c.json(errorBody(RATE_LIMITED_CODE, 'Too many requests. Try again later.'), 429);
}

export interface RateLimitsOptions {
  limits: LimitsConfig['rate'];
  /** Reverse proxy hops in front of the API. 0 reads the socket address. */
  trustedProxyHops: number;
  now?: () => number;
}

/** Key of the one instance-wide bucket in the global group creation limiter. */
const GLOBAL_KEY = 'instance';

/** How a group create ended. The limiter gives back what that outcome does not use. */
export type CreateOutcome =
  /** A new group was stored. Both budgets stay used. */
  | 'created'
  /** A retry of an earlier create. The first create used the budgets. Both are given back. */
  | 'replay'
  /** The request was refused for what it holds (bad body, ID in use). The IP stays charged. */
  | 'rejected'
  /** The server refused for its own limits or failed. Nobody did wrong. Both are given back. */
  | 'refused';

/** A hold on the group creation budgets, made before the work and settled after it. */
interface CreateReservation {
  settle(outcome: CreateOutcome): void;
}

/** What a PIN request does with the slow hash. */
export type PinWorkKind =
  /** Checks a PIN against the stored hash (and may hash a new one). Uses the attempt budgets. */
  | 'verify'
  /** Only hashes a new PIN: the first PIN of a group. */
  | 'hash';

/** A hold on the PIN budgets and on a hash slot, made before the slow work and settled after. */
interface PinWork {
  /** Resolves when a hash slot is free. Run the hash only after it. */
  ready: Promise<void>;
  /**
   * Frees the hash slot. For `verify`, a right PIN gives the attempt tokens back; the check
   * tokens are never given back. Call once, also when the work failed.
   */
  settle(correct: boolean): void;
}

/** Retry-After of a PIN request refused because every hash slot and wait place is taken. */
const PIN_BUSY_RETRY_SECONDS = 1;

/** Middleware set for the API. Build once for each app, so the counters are per process. */
export interface RateLimits {
  /**
   * Holds one group creation from the IP budget and from the instance-wide budget, in one step.
   * Returns the 429 response when either is empty.
   */
  reserveGroupCreate(c: Context): CreateReservation | Response;
  /**
   * Counts one failed auth attempt of the request IP. Call it only for a request that did NOT
   * present a valid token. Returns whether the IP is still within its budget. A request with a
   * valid token never reaches it, so this budget cannot lock out a member (F3).
   */
  chargeAuthFailure(c: Context): TakeResult;
  /**
   * Reads the failed-auth budget of the request IP without using a token (M4 security review,
   * T9). A request whose IP has spent it gets 429 before any further database read.
   */
  checkAuthFailure(c: Context): TakeResult;
  /**
   * Takes `units` of import commit work from the IP and the group budgets
   * (`batchCommitEventsPerIp`, `batchCommitEventsPerGroup`), in one step, or none (M4 review, T1).
   * Buckets of their own, never the push buckets.
   */
  takeCommitWork(c: Context, groupId: string, units: number): TakeResult;
  /** Gives commit work units back, for a commit that turned out to be a stored repeat. */
  refundCommitWork(c: Context, groupId: string, units: number): void;
  /** Most units that one push may take: the smaller capacity of the two commit budgets. */
  commitWorkCapacity: number;
  /**
   * Takes `units` of receipt work from the IP and the group budgets (`receiptWorkPerIp`,
   * `receiptWorkPerGroup`), in one step, or none (M5 security review, U1). Buckets of their
   * own, never the push buckets.
   */
  takeReceiptWork(c: Context, groupId: string, units: number): TakeResult;
  /**
   * Holds what a PIN request needs before its slow scrypt work, in this order (PIN review, R1):
   *
   * | Step | Refused with |
   * |---|---|
   * | A hash slot or a place in the short wait queue (`pinHashSlots`) | 429, nothing used |
   * | One token of the PIN check budgets of the IP and the group, never given back | 429 |
   * | For `verify`, one token of the wrong-PIN budgets of the IP and the group | 429 |
   *
   * The budgets are taken in one atomic step, so a burst of parallel requests cannot pass a stale
   * check (F16). A right PIN gives the wrong-PIN tokens back, not the check tokens, so a right
   * PIN cannot buy unlimited hash work. Only a holder of the group token reaches this, and the
   * sync of a device with a grant never does, so nobody can lock out members who already entered
   * the PIN (F3).
   */
  reservePinWork(c: Context, groupId: string, kind: PinWorkKind): PinWork | Response;
  /** Refills the PIN budgets of a group. Called after a link rotation cut out the old link. */
  resetPinAttempts(groupId: string): void;
  /** Push budgets for the IP, then the authenticated group. Mount after `groupAuth`. */
  push: MiddlewareHandler<GroupAuthEnv>;
  /** Pull budgets for the IP, then the authenticated group. Mount after `groupAuth`. */
  pull: MiddlewareHandler<GroupAuthEnv>;
  /**
   * Push budgets for the unlock route: the IP bucket of push, and a group bucket of its own. The
   * group part must not be the push bucket of the group: a stranger with only the link could then
   * spend it and stop the sync of members who hold a grant (F3).
   */
  unlock: MiddlewareHandler<GroupAuthEnv>;
  /**
   * Upload budgets for attachment files: buckets of their own (`uploadPerIp`, `uploadPerGroup`),
   * never the push buckets, so a burst of photos cannot lock out sync (F3). Mount after
   * `groupAuth`, before the body is read.
   */
  upload: MiddlewareHandler<GroupAuthEnv>;
  /**
   * Download budgets for attachment files: the pull budget of the IP, and a group bucket of its
   * own with the pull size, so showing many photos cannot use the pull bucket of the sync.
   */
  download: MiddlewareHandler<GroupAuthEnv>;
  /** Budget of the public rate table (`GET /v1/rates`), for each client IP. No group, no auth. */
  rates: MiddlewareHandler;
  /** Account requests with no session yet (D52): `accountPerIp`. */
  account: MiddlewareHandler;
  /**
   * Takes one account creation from the instance-wide budget (`accountCreateGlobal`). Give it
   * back with `refundAccountCreate` when no account was stored, so failed requests from many
   * addresses cannot use it up (Fable review, A5).
   */
  takeAccountCreate(): TakeResult;
  refundAccountCreate(): void;
  /**
   * One request of a signed-in device: the IP budget (`accountSessionPerIp`), then the account's
   * (`accountSessionPerAccount`), in one step (Fable review, A4). `accountAuth` takes it for every
   * session route, after the session was found.
   */
  takeAccountSession(c: Context, accountId: string): TakeResult;
  /** A new device that asks whether its code was approved (D52): `devicePollPerIp`. */
  devicePoll: MiddlewareHandler;
  /**
   * Group delete budgets: buckets of their own (`groupDeletePerIp`,
   * `groupDeletePerGroup`), never the push buckets. Mount after `groupAuth`.
   */
  groupDelete: MiddlewareHandler<GroupAuthEnv>;
}

/** Key prefix of the unlock buckets in the push group limiter. Group IDs are UUIDs. */
const UNLOCK_KEY_PREFIX = 'unlock:';

/** Key prefix of the attachment download buckets in the pull group limiter. */
const DOWNLOAD_KEY_PREFIX = 'attachment:';

/** Builds the rate limit middleware from the limits file. */
export function createRateLimits(options: RateLimitsOptions): RateLimits {
  const { limits, trustedProxyHops } = options;
  const make = (budget: RateBudget, failClosed = false) =>
    createRateLimiter({ budget, maxKeys: limits.maxTrackedKeys, failClosed, now: options.now });
  const create = make(limits.groupCreate);
  const createGlobal = make(limits.groupCreateGlobal);
  const authFail = make(limits.authFailure);
  const pushGroup = make(limits.pushPerGroup);
  const pushIp = make(limits.pushPerIp);
  const pullGroup = make(limits.pullPerGroup);
  const pullIp = make(limits.pullPerIp);
  // PIN budgets fail closed (R3): filling the key map must not refill a used bucket.
  const pinGroup = make(limits.pinAttemptPerGroup, true);
  const pinIp = make(limits.pinAttemptPerIp, true);
  const checkGroup = make(limits.pinCheckPerGroup, true);
  const checkIp = make(limits.pinCheckPerIp, true);
  const ratesIp = make(limits.ratesPerIp);
  const accountIp = make(limits.accountPerIp);
  const accountGlobal = make(limits.accountCreateGlobal);
  const sessionAccount = make(limits.accountSessionPerAccount);
  const sessionIp = make(limits.accountSessionPerIp);
  const devicePollIp = make(limits.devicePollPerIp);
  const uploadGroup = make(limits.uploadPerGroup);
  const uploadIp = make(limits.uploadPerIp);
  const deleteGroup = make(limits.groupDeletePerGroup);
  const deleteIp = make(limits.groupDeletePerIp);
  const commitGroup = make(limits.batchCommitEventsPerGroup);
  const commitIp = make(limits.batchCommitEventsPerIp);
  const receiptGroup = make(limits.receiptWorkPerGroup);
  const receiptIp = make(limits.receiptWorkPerIp);
  const pinGate = createWorkGate(limits.pinHashSlots);

  const perIp = (byIp: RateLimiter) =>
    createMiddleware(async (c, next) => {
      const r = byIp.take(clientIpKey(c, trustedProxyHops));
      if (!r.allowed) return tooManyRequests(c, r.retryAfterSeconds);
      await next();
    });

  const both = (byGroup: RateLimiter, byIp: RateLimiter, groupKeyPrefix = '') =>
    createMiddleware<GroupAuthEnv>(async (c, next) => {
      // The IP is first. A request that its IP budget refuses must not use the group budget,
      // which the whole group shares. One atomic step, so a burst cannot pass a stale check.
      const r = takeAll([
        [byIp, clientIpKey(c, trustedProxyHops)],
        [byGroup, `${groupKeyPrefix}${c.get('group').id}`],
      ]);
      if (!r.allowed) return tooManyRequests(c, r.retryAfterSeconds);
      await next();
    });

  return {
    reserveGroupCreate(c) {
      const ip = clientIpKey(c, trustedProxyHops);
      const r = takeAll([
        [create, ip],
        [createGlobal, GLOBAL_KEY],
      ]);
      if (!r.allowed) return tooManyRequests(c, r.retryAfterSeconds);
      let settled = false;
      return {
        settle(outcome) {
          if (settled) return;
          settled = true;
          if (outcome === 'created') return;
          // Only a stored group counts against the instance-wide budget, so garbage requests
          // from many addresses cannot use it up for everyone.
          createGlobal.refund(GLOBAL_KEY);
          if (outcome !== 'rejected') create.refund(ip);
        },
      };
    },
    chargeAuthFailure(c) {
      // take is atomic. An empty bucket refuses and stays empty.
      return authFail.take(clientIpKey(c, trustedProxyHops));
    },
    checkAuthFailure(c) {
      return authFail.check(clientIpKey(c, trustedProxyHops));
    },
    takeCommitWork(c, groupId, units) {
      // The IP first, so a refused IP never uses the budget that the whole group shares.
      return takeAll([
        [commitIp, clientIpKey(c, trustedProxyHops), units],
        [commitGroup, groupId, units],
      ]);
    },
    refundCommitWork(c, groupId, units) {
      commitIp.refund(clientIpKey(c, trustedProxyHops), units);
      commitGroup.refund(groupId, units);
    },
    commitWorkCapacity: Math.min(
      limits.batchCommitEventsPerGroup.max,
      limits.batchCommitEventsPerIp.max,
    ),
    takeReceiptWork(c, groupId, units) {
      // The IP first, so a refused IP never uses the budget that the whole group shares.
      return takeAll([
        [receiptIp, clientIpKey(c, trustedProxyHops), units],
        [receiptGroup, groupId, units],
      ]);
    },
    reservePinWork(c, groupId, kind) {
      // The slot first: a request refused for load uses no budget.
      const slot = pinGate.enter();
      if (slot === null) return tooManyRequests(c, PIN_BUSY_RETRY_SECONDS);
      const ip = clientIpKey(c, trustedProxyHops);
      // The IP buckets are first, so an IP over its budget is the reason given.
      const buckets: BucketRef[] =
        kind === 'verify'
          ? [
              [checkIp, ip],
              [pinIp, ip],
              [checkGroup, groupId],
              [pinGroup, groupId],
            ]
          : [
              [checkIp, ip],
              [checkGroup, groupId],
            ];
      const r = takeAll(buckets);
      if (!r.allowed) {
        slot.release();
        return tooManyRequests(c, r.retryAfterSeconds);
      }
      let settled = false;
      return {
        ready: slot.ready,
        settle(correct) {
          if (settled) return;
          settled = true;
          slot.release();
          if (kind !== 'verify' || !correct) return;
          pinIp.refund(ip);
          pinGroup.refund(groupId);
        },
      };
    },
    resetPinAttempts(groupId) {
      pinGroup.reset(groupId);
      checkGroup.reset(groupId);
    },
    push: both(pushGroup, pushIp),
    pull: both(pullGroup, pullIp),
    unlock: both(pushGroup, pushIp, UNLOCK_KEY_PREFIX),
    upload: both(uploadGroup, uploadIp),
    download: both(pullGroup, pullIp, DOWNLOAD_KEY_PREFIX),
    groupDelete: both(deleteGroup, deleteIp),
    rates: perIp(ratesIp),
    account: perIp(accountIp),
    takeAccountCreate: () => accountGlobal.take(GLOBAL_KEY),
    refundAccountCreate: () => accountGlobal.refund(GLOBAL_KEY),
    takeAccountSession(c, accountId) {
      // The IP first, so a refused IP never uses the account's budget.
      return takeAll([
        [sessionIp, clientIpKey(c, trustedProxyHops)],
        [sessionAccount, accountId],
      ]);
    },
    devicePoll: perIp(devicePollIp),
  };
}
