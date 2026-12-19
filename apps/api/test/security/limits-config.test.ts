import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_IMPORT_BATCH_EVENTS, MAX_RECEIPT_ASSIGNEE_ENTRIES } from '@balance/schema';
import { ConfigError, DEFAULT_LIMITS, loadConfig, loadLimits, parseLimits } from '../../src/config';
import { commitWorkUnits } from '../../src/db/event-store';

const limitsPath = new URL('../../../../config/limits.json', import.meta.url).pathname;

describe('limits file', () => {
  it('an older file without the optional keys gets the documented defaults', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as {
      rate: Record<string, unknown>;
      quota: Record<string, unknown>;
      sync?: unknown;
      stream?: unknown;
      upload?: unknown;
    };
    delete base.rate.groupCreateGlobal;
    delete base.rate.pinCheckPerGroup;
    delete base.rate.pinCheckPerIp;
    delete base.rate.pinHashSlots;
    delete base.rate.ratesPerIp;
    delete base.rate.accountCreateGlobal;
    delete base.rate.accountSessionPerAccount;
    delete base.rate.accountSessionPerIp;
    delete base.quota.maxInstanceGroups;
    delete base.quota.maxInstanceStorageBytes;
    delete base.quota.maxInstanceAttachmentBytes;
    delete (base as { rateFetch?: unknown }).rateFetch;
    delete base.rate.batchCommitEventsPerGroup;
    delete base.rate.batchCommitEventsPerIp;
    delete base.rate.receiptWorkPerGroup;
    delete base.rate.receiptWorkPerIp;
    delete base.quota.maxBatchBytes;
    delete base.quota.openBatchMaxAgeDays;
    delete base.sync;
    delete base.stream;
    delete base.upload;
    delete (base as { scan?: unknown }).scan;
    delete (base as { demo?: unknown }).demo;
    expect(parseLimits(JSON.stringify(base))).toEqual(DEFAULT_LIMITS);
  });

  it('reads the demo section and refuses a reset interval outside 1 to 168 hours (D36)', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as Record<string, unknown>;
    const demo = (d: Record<string, unknown>) => JSON.stringify({ ...base, demo: d });
    expect(parseLimits(demo({ resetHours: 1 })).demo).toEqual({
      ...DEFAULT_LIMITS.demo,
      resetHours: 1,
    });
    expect(parseLimits(demo({ resetHours: 168 })).demo.resetHours).toBe(168);
    for (const bad of [0, 169, 2.5, '6']) {
      expect(() => parseLimits(demo({ resetHours: bad }))).toThrow(ConfigError);
    }
    expect(() => parseLimits(demo({ maxEventsPerGroup: 0 }))).toThrow(ConfigError);
    expect(() => parseLimits(demo({ enabled: true }))).toThrow(ConfigError);
  });

  it('config/limits.json is valid and equals the built-in defaults', () => {
    expect(loadLimits(limitsPath)).toEqual(DEFAULT_LIMITS);
  });

  it('ignores comment keys and rejects unknown keys, zero, and bad JSON', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as Record<string, unknown>;
    expect(() => parseLimits(JSON.stringify({ ...base, _x: 'note' }))).not.toThrow();
    expect(() => parseLimits(JSON.stringify({ ...base, extra: 1 }))).toThrow(ConfigError);
    expect(() => parseLimits('{')).toThrow(ConfigError);
    const zero = { ...base, quota: { ...(base.quota as object), maxEventsPerGroup: 0 } };
    expect(() => parseLimits(JSON.stringify(zero))).toThrow(ConfigError);
  });

  it('reads the attachment cap and the rate band, and refuses a band of 1 or less (S2, S12)', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as {
      quota: Record<string, unknown>;
    };
    const parsed = parseLimits(
      JSON.stringify({
        ...base,
        quota: { ...base.quota, maxInstanceAttachmentBytes: 5_000_000 },
        rateFetch: { maxDailyMoveFactor: 2.5 },
      }),
    );
    expect(parsed.quota.maxInstanceAttachmentBytes).toBe(5_000_000);
    expect(parsed.rateFetch.maxDailyMoveFactor).toBe(2.5);
    const bad = (factor: number) =>
      parseLimits(JSON.stringify({ ...base, rateFetch: { maxDailyMoveFactor: factor } }));
    expect(() => bad(1)).toThrow(ConfigError);
    expect(() => bad(0.5)).toThrow(ConfigError);
    expect(() => bad(1_000_001)).toThrow(ConfigError);
    expect(() => bad(1.01)).not.toThrow();
  });

  it('refuses a batch commit budget below the largest batch (M4 review, T1)', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as { rate: object };
    const low = {
      ...base,
      rate: { ...base.rate, batchCommitEventsPerGroup: { max: 10_199, windowSeconds: 3600 } },
    };
    expect(() => parseLimits(JSON.stringify(low))).toThrow(ConfigError);
  });

  it('refuses a receipt work budget below the largest receipt (M5 review, U1)', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as { rate: object };
    const withRate = (key: string, max: number) =>
      JSON.stringify({ ...base, rate: { ...base.rate, [key]: { max, windowSeconds: 60 } } });
    for (const key of ['receiptWorkPerGroup', 'receiptWorkPerIp']) {
      expect(() => parseLimits(withRate(key, MAX_RECEIPT_ASSIGNEE_ENTRIES - 1))).toThrow(
        ConfigError,
      );
      expect(parseLimits(withRate(key, MAX_RECEIPT_ASSIGNEE_ENTRIES)).rate).toMatchObject({
        [key]: { max: MAX_RECEIPT_ASSIGNEE_ENTRIES },
      });
    }
  });

  it('lets the largest legal import commit within the default budgets (M4 review, T1)', () => {
    const units = commitWorkUnits(MAX_IMPORT_BATCH_EVENTS, DEFAULT_LIMITS.quota.maxBatchBytes);
    expect(units).toBeLessThanOrEqual(MAX_IMPORT_BATCH_EVENTS);
    expect(units).toBeLessThanOrEqual(DEFAULT_LIMITS.rate.batchCommitEventsPerGroup.max);
    expect(units).toBeLessThanOrEqual(DEFAULT_LIMITS.rate.batchCommitEventsPerIp.max);
    // The byte cap alone, in units, stays below the largest count: bytes never cost more.
    expect(commitWorkUnits(1, DEFAULT_LIMITS.quota.maxBatchBytes)).toBeLessThan(
      MAX_IMPORT_BATCH_EVENTS,
    );
  });

  it('reads the scan section and refuses values that break its caps', () => {
    const base = JSON.parse(readFileSync(limitsPath, 'utf8')) as { scan: Record<string, unknown> };
    const withScan = (patch: Record<string, unknown>) =>
      JSON.stringify({ ...base, scan: { ...base.scan, ...patch } });
    expect(parseLimits(withScan({ perGroupPerDay: 5 })).scan.perGroupPerDay).toBe(5);
    // A group can use at most 10000 scans a day, an image at most 3,000,000 bytes (Caddy: 3 MB).
    for (const patch of [
      { perGroupPerDay: 0 },
      { perGroupPerDay: 10_001 },
      { maxImageBytes: 3_000_001 },
      { maxImageSide: 16_385 },
      { maxImagePixels: 50_000_001 },
      { jobTtlSeconds: 29 },
      { jobTtlSeconds: 3_601 },
      { maxRetainedJobs: 10_001 },
      { bodyDeadlineSeconds: 301 },
      { unknownKey: 1 },
    ]) {
      expect(() => parseLimits(withScan(patch)), JSON.stringify(patch)).toThrow(ConfigError);
    }
  });

  it('reports a missing file', () => {
    expect(() => loadLimits('/nonexistent/limits.json')).toThrow(ConfigError);
  });
});

describe('security env keys', () => {
  const good = {
    API_PORT: '8787',
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    OBJECT_STORAGE_ENDPOINT: 'http://localhost:9000',
    OBJECT_STORAGE_ACCESS_KEY: 'balance',
    OBJECT_STORAGE_SECRET_KEY: 'a-real-secret-key',
  };
  const issues = (env: Record<string, string>): string[] => {
    try {
      loadConfig({ ...good, ...env });
    } catch (err) {
      if (err instanceof ConfigError) return err.issues;
      throw err;
    }
    return [];
  };

  it('defaults to loopback, no proxy, and production mode', () => {
    const c = loadConfig(good);
    expect(c.host).toBe('127.0.0.1');
    expect(c.trustedProxyHops).toBe(0);
    expect(c.appEnv).toBe('production');
    expect(c.limitsFile).toBe('config/limits.json');
  });

  it('reads the proxy hop count, and TRUST_PROXY=true as one hop', () => {
    expect(loadConfig({ ...good, TRUSTED_PROXY_HOPS: '2' }).trustedProxyHops).toBe(2);
    const old = loadConfig({ ...good, TRUST_PROXY: 'true' });
    expect(old.trustedProxyHops).toBe(1);
  });

  it('rejects a bad or conflicting proxy setting', () => {
    expect(issues({ TRUSTED_PROXY_HOPS: '-1' })).toHaveLength(1);
    expect(issues({ TRUSTED_PROXY_HOPS: '9' })).toHaveLength(1);
    expect(issues({ TRUST_PROXY: 'yes' })).toHaveLength(1);
    expect(issues({ TRUST_PROXY: 'true', TRUSTED_PROXY_HOPS: '0' })[0]).toContain('disagree');
    expect(issues({ TRUST_PROXY: 'false', TRUSTED_PROXY_HOPS: '1' })[0]).toContain('disagree');
  });

  it('refuses a non-loopback bind with no proxy unless that is acknowledged (F3)', () => {
    const bad = issues({ API_HOST: '0.0.0.0' });
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain('TRUSTED_PROXY_HOPS');
    expect(bad[0]).toContain('API_ACK_NO_PROXY');
    expect(issues({ API_HOST: '0.0.0.0', TRUSTED_PROXY_HOPS: '1' })).toEqual([]);
    expect(issues({ API_HOST: '0.0.0.0', API_ACK_NO_PROXY: 'true' })).toEqual([]);
    for (const loop of ['127.0.0.1', '127.1.2.3', '::1', '[::1]', 'localhost']) {
      expect(issues({ API_HOST: loop })).toEqual([]);
    }
    expect(issues({ API_HOST: '::' })).toHaveLength(1);
    expect(issues({ API_ACK_NO_PROXY: 'maybe' })).toHaveLength(1);
  });

  it('the shipped api.env.example starts in the Caddy topology once passwords are set', () => {
    const text = readFileSync(
      new URL('../../../../config/api.env.example', import.meta.url),
      'utf8',
    );
    const env: Record<string, string> = {};
    for (const line of text.split('\n')) {
      const m = /^([A-Z_]+)=(.*)$/.exec(line);
      if (m?.[1] !== undefined) env[m[1]] = m[2] ?? '';
    }
    expect(env.TRUSTED_PROXY_HOPS).toBe('1');
    const c = loadConfig({
      ...env,
      DATABASE_URL: 'postgres://balance:s3cret-x@postgres:5432/balance',
      OBJECT_STORAGE_SECRET_KEY: 's3cret-y',
    });
    expect(c.objectStorage.driver).toBe('s3');
    expect(c.trustedProxyHops).toBe(1);
    expect(c.host).toBe('0.0.0.0');
    expect(env.CORS_ALLOWED_ORIGINS).toBeUndefined();
  });

  it('refuses the placeholder passwords unless in development (F10)', () => {
    const placeholder = 'postgres://balance:change-me@postgres:5432/balance';
    const bad = issues({ DATABASE_URL: placeholder });
    expect(bad).toHaveLength(1);
    expect(bad[0]).toContain('DATABASE_URL');
    expect(bad.join(' ')).not.toContain('change-me@');
    expect(issues({ DATABASE_URL: placeholder, API_ENV: 'production' })).toHaveLength(1);
    expect(issues({ DATABASE_URL: placeholder, API_ENV: 'development' })).toEqual([]);
    expect(issues({ POSTGRES_PASSWORD: 'change-me' })).toHaveLength(1);
    expect(issues({ MINIO_ROOT_PASSWORD: 'Change-Me-min-8-chars' })).toHaveLength(1);
    expect(issues({ MINIO_ROOT_PASSWORD: 'a-real-secret-1' })).toEqual([]);
    expect(issues({ API_ENV: 'staging' })).toHaveLength(1);
  });

  it('refuses CORS_ALLOWED_ORIGINS: same origin only (F19)', () => {
    expect(issues({ CORS_ALLOWED_ORIGINS: 'https://a.example' })[0]).toContain('one origin');
    expect(issues({ CORS_ALLOWED_ORIGINS: '' })).toEqual([]);
  });
});
