import { isRecord } from '@balance/core';
import { isIP } from 'node:net';
import type { Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { ApiEnv } from '../http/route';
import type { LimitsConfig, RateBudget, WorkSlots } from '../config';
import { tooManyRequests } from '../http/errors';

/** In memory per process; nothing is logged, and no request data is held beyond map keys. */

export interface TakeResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

interface Bucket {
  tokens: number;
  at: number;
}

/** At the key cap full buckets go, then LRU; `failClosed` refuses a new key instead (R3). */
export function createRateLimiter(options: {
  budget: RateBudget;
  maxKeys: number;
  failClosed?: boolean;
  now?: () => number;
}) {
  const { budget, maxKeys } = options;
  const failClosed = options.failClosed ?? false;
  const now = options.now ?? (() => Date.now());
  const capacity = budget.max;
  const perMs = budget.max / (budget.windowSeconds * 1000);
  const buckets = new Map<string, Bucket>();

  const refilled = (b: Bucket, t: number) =>
    Math.min(capacity, b.tokens + Math.max(0, t - b.at) * perMs);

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
    const seconds = Math.ceil((Math.min(cost, capacity) - tokens) / perMs / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(1, seconds) };
  }

  function noRoom(key: string, t: number): TakeResult | null {
    if (!failClosed || buckets.has(key) || buckets.size < maxKeys) return null;
    sweep(t);
    if (buckets.size < maxKeys) return null;
    let soonest = Number.POSITIVE_INFINITY;
    for (const b of buckets.values()) soonest = Math.min(soonest, capacity - refilled(b, t));
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(soonest / perMs / 1000)) };
  }

  return {
    check(key: string, cost = 1): TakeResult {
      const t = now();
      return noRoom(key, t) ?? verdict(read(key, t), cost);
    },
    take(key: string, cost = 1): TakeResult {
      const t = now();
      const full = noRoom(key, t);
      if (full !== null) return full;
      const tokens = read(key, t);
      const result = verdict(tokens, cost);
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
      buckets.set(key, { tokens: tokens - cost, at: t });
      return result;
    },
    refund(key: string, cost = 1): void {
      const b = buckets.get(key);
      if (b === undefined) return;
      const t = now();
      const tokens = Math.min(capacity, refilled(b, t) + cost);
      if (tokens >= capacity) buckets.delete(key);
      else buckets.set(key, { tokens, at: t });
    },
    reset(key: string): void {
      buckets.delete(key);
    },
    size: () => buckets.size,
  };
}

export type RateLimiter = ReturnType<typeof createRateLimiter>;

type BucketRef = readonly [limiter: RateLimiter, key: string, cost?: number];

/** All or none, synchronously (F16); the IP goes first so a refusal spends no shared bucket. */
export function takeFromAll(buckets: readonly BucketRef[]): TakeResult {
  for (const [limiter, key, cost] of buckets) {
    const r = limiter.check(key, cost);
    if (!r.allowed) return r;
  }
  for (const [limiter, key, cost] of buckets) limiter.take(key, cost);
  return { allowed: true, retryAfterSeconds: 0 };
}

/** A /64 key would give a /56 line 256 budgets (A5). */
function ipv6Prefix(ip: string): string {
  const [head = '', tail = ''] = ip.split('::');
  const a = head === '' ? [] : head.split(':');
  const b = tail === '' ? [] : tail.split(':');
  const missing = ip.includes('::') ? 8 - a.length - b.length : 0;
  const groups = [...a, ...Array<string>(Math.max(0, missing)).fill('0'), ...b];
  const [g1 = 0, g2 = 0, g3 = 0, g4 = 0] = groups.map((g) => Number.parseInt(g, 16) || 0);
  return `${[g1, g2, g3, g4 & 0xff00].map((g) => g.toString(16)).join(':')}::/56`;
}

export function normalizeIp(raw: string): string | null {
  const ip = raw.trim().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1] !== undefined && isIP(mapped[1]) === 4) return mapped[1];
  const kind = isIP(ip);
  if (kind === 4) return ip;
  if (kind === 6) return ipv6Prefix(ip.split('%')[0] ?? ip);
  return null;
}

/**
 * With N trusted hops the client is the Nth `X-Forwarded-For` entry from the right; with no socket,
 * one shared key.
 */
export function clientIpKey(c: Context, trustedProxyHops: number): string {
  if (trustedProxyHops > 0) {
    const entries = c.req.header('x-forwarded-for')?.split(',');
    const entry = entries === undefined ? undefined : entries[entries.length - trustedProxyHops];
    const ip = entry === undefined ? null : normalizeIp(entry);
    if (ip !== null) return ip;
  }
  const incoming = isRecord(c.env) ? c.env.incoming : undefined;
  const socket = isRecord(incoming) ? incoming.socket : undefined;
  const address = isRecord(socket) ? socket.remoteAddress : undefined;
  const ip = typeof address === 'string' ? normalizeIp(address) : null;
  return ip ?? 'unknown';
}

/** Slow work (R1): `running` slots, then `queued` places; null when full. Release once. */
export function createWorkGate(slots: WorkSlots) {
  let active = 0;
  const queue: (() => void)[] = [];

  function next(): void {
    const start = queue.shift();
    if (start === undefined) active -= 1;
    else start(); // the freed slot passes straight to the next waiter
  }

  return {
    enter(): { ready: Promise<void>; release(): void } | null {
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        next();
      };
      if (active < slots.running) {
        active += 1;
        return { ready: Promise.resolve(), release };
      }
      if (queue.length >= slots.queued) return null;
      let start!: () => void;
      const ready = new Promise<void>((resolve) => {
        start = resolve;
      });
      queue.push(start);
      return {
        ready,
        release: () => {
          const at = queue.indexOf(start);
          if (at >= 0 && !released) {
            released = true;
            queue.splice(at, 1);
            return;
          }
          release();
        },
      };
    },
    running: () => active,
    waiting: () => queue.length,
  };
}

/** Bodies in flight per process and IP key (S1): never waits, null means 429. Release once. */
export function createUploadSlots(
  limits: Pick<LimitsConfig['upload'], 'maxInFlight' | 'maxInFlightPerIp'>,
) {
  const gate = createWorkGate({ running: limits.maxInFlight, queued: 0 });
  const byIp = new Map<string, number>();
  return {
    enter(ipKey: string): (() => void) | null {
      const used = byIp.get(ipKey) ?? 0;
      if (used >= limits.maxInFlightPerIp) return null;
      const slot = gate.enter();
      if (slot === null) return null;
      byIp.set(ipKey, used + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        slot.release();
        const left = (byIp.get(ipKey) ?? 1) - 1;
        if (left > 0) byIp.set(ipKey, left);
        else byIp.delete(ipKey);
      };
    },
    inFlight: () => gate.running(),
    inFlightFor: (ipKey: string) => byIp.get(ipKey) ?? 0,
  };
}

/** `created` keeps both budgets, `replay`/`refused` refund both, `rejected` keeps the IP's. */
export type CreateOutcome = 'created' | 'replay' | 'rejected' | 'refused';

export type PinWorkKind = 'verify' | 'hash';

const GLOBAL_KEY = 'instance';
const PIN_BUSY_RETRY_SECONDS = 1;

/** IP first in every pair; each kind of work has its own buckets, so no burst stops sync (F3). */
export function createRateLimits(options: {
  limits: LimitsConfig['rate'];
  trustedProxyHops: number;
  now?: () => number;
}) {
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
  const accountGlobal = make(limits.accountCreateGlobal);
  const sessionAccount = make(limits.accountSessionPerAccount);
  const sessionIp = make(limits.accountSessionPerIp);
  const commitGroup = make(limits.batchCommitEventsPerGroup);
  const commitIp = make(limits.batchCommitEventsPerIp);
  const receiptGroup = make(limits.receiptWorkPerGroup);
  const receiptIp = make(limits.receiptWorkPerIp);
  const pinGate = createWorkGate(limits.pinHashSlots);
  const ipOf = (c: Context) => clientIpKey(c, trustedProxyHops);

  const perIp = (byIp: RateLimiter) =>
    createMiddleware(async (c, next) => {
      const r = byIp.take(ipOf(c));
      if (!r.allowed) return tooManyRequests(c, r.retryAfterSeconds);
      await next();
    });

  const both = (byGroup: RateLimiter, byIp: RateLimiter, groupKeyPrefix = '') =>
    createMiddleware<ApiEnv>(async (c, next) => {
      const r = takeFromAll([
        [byIp, ipOf(c)],
        [byGroup, `${groupKeyPrefix}${c.get('group').id}`],
      ]);
      if (!r.allowed) return tooManyRequests(c, r.retryAfterSeconds);
      await next();
    });

  const work =
    (byIp: RateLimiter, byGroup: RateLimiter) => (c: Context, groupId: string, units: number) =>
      takeFromAll([
        [byIp, ipOf(c), units],
        [byGroup, groupId, units],
      ]);

  return {
    reserveGroupCreate(c: Context): { settle(outcome: CreateOutcome): void } | Response {
      const ip = ipOf(c);
      const r = takeFromAll([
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
          // Only a stored group counts against the instance budget.
          createGlobal.refund(GLOBAL_KEY);
          if (outcome !== 'rejected') create.refund(ip);
        },
      };
    },
    chargeAuthFailure: (c: Context) => authFail.take(ipOf(c)),
    /** 429 before any further read (T9). */
    checkAuthFailure: (c: Context) => authFail.check(ipOf(c)),
    takeCommitWork: work(commitIp, commitGroup),
    refundCommitWork(c: Context, groupId: string, units: number) {
      commitIp.refund(ipOf(c), units);
      commitGroup.refund(groupId, units);
    },
    commitWorkCapacity: Math.min(
      limits.batchCommitEventsPerGroup.max,
      limits.batchCommitEventsPerIp.max,
    ),
    takeReceiptWork: work(receiptIp, receiptGroup),
    /**
     * A hash slot, then a never-refunded PIN check token, and for `verify` a wrong-PIN token a
     * right PIN gives back (R1).
     */
    reservePinWork(
      c: Context,
      groupId: string,
      kind: PinWorkKind,
    ): { ready: Promise<void>; settle(correct: boolean): void } | Response {
      // The slot first: a request refused for load uses no budget.
      const slot = pinGate.enter();
      if (slot === null) return tooManyRequests(c, PIN_BUSY_RETRY_SECONDS);
      const ip = ipOf(c);
      const r = takeFromAll(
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
            ],
      );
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
    resetPinAttempts(groupId: string) {
      pinGroup.reset(groupId);
      checkGroup.reset(groupId);
    },
    push: both(pushGroup, pushIp),
    pull: both(pullGroup, pullIp),
    // Not the push bucket of the group: a stranger with only the link could spend it (F3).
    unlock: both(pushGroup, pushIp, 'unlock:'),
    upload: both(make(limits.uploadPerGroup), make(limits.uploadPerIp)),
    download: both(pullGroup, pullIp, 'attachment:'),
    groupDelete: both(make(limits.groupDeletePerGroup), make(limits.groupDeletePerIp)),
    rates: perIp(make(limits.ratesPerIp)),
    account: perIp(make(limits.accountPerIp)),
    /** Stored accounts (A5); refund when none was stored. */
    takeAccountCreate: () => accountGlobal.take(GLOBAL_KEY),
    refundAccountCreate: () => accountGlobal.refund(GLOBAL_KEY),
    /** Signed-in device budgets (A4). */
    takeAccountSession: (c: Context, accountId: string) =>
      takeFromAll([
        [sessionIp, ipOf(c)],
        [sessionAccount, accountId],
      ]),
    devicePoll: perIp(make(limits.devicePollPerIp)),
  };
}

export type RateLimits = ReturnType<typeof createRateLimits>;
