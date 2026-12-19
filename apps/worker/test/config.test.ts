import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_TICK_SECONDS,
  loadWorkerConfig,
  WorkerConfigError,
} from '../src/config';

const good = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  OBJECT_STORAGE_DRIVER: 'filesystem',
  OBJECT_STORAGE_PATH: '/var/lib/balance/files',
};

/** Parses a KEY=value env file, ignoring comments and blank lines. */
function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (m !== null) out[m[1] as string] = m[2] as string;
  }
  return out;
}

describe('loadWorkerConfig', () => {
  it('accepts a good env and applies defaults', () => {
    const c = loadWorkerConfig(good);
    expect(c.tickSeconds).toBe(DEFAULT_TICK_SECONDS);
    expect(c.batchSize).toBe(DEFAULT_BATCH_SIZE);
    expect(c.limitsFile).toBe('config/limits.json');
    expect(c.healthFile).toBeNull();
    expect(c.workerEnv).toBe('production');
  });

  it('lists every problem', () => {
    const load = () =>
      loadWorkerConfig({
        DATABASE_URL: 'mysql://x',
        OBJECT_STORAGE_DRIVER: 'filesystem',
        OBJECT_STORAGE_PATH: '/files',
        LOG_LEVEL: 'loud',
        WORKER_TICK_SECONDS: '1',
        WORKER_BATCH_SIZE: '0',
        WORKER_ENV: 'staging',
      });
    expect(load).toThrow(WorkerConfigError);
    expect(load).toThrow(/^Invalid worker configuration/);
    expect(load).toThrow(
      expect.objectContaining({ issues: Array.from({ length: 5 }, () => expect.any(String)) }),
    );
  });

  it('refuses a placeholder password unless in development', () => {
    const env = {
      DATABASE_URL: 'postgres://balance:change-me@postgres:5432/balance',
      OBJECT_STORAGE_DRIVER: 'filesystem',
      OBJECT_STORAGE_PATH: '/var/lib/balance/files',
    };
    expect(() => loadWorkerConfig(env)).toThrow(/placeholder password/);
    expect(loadWorkerConfig({ ...env, WORKER_ENV: 'development' }).workerEnv).toBe('development');
  });

  it('starts from the shipped example once the password is set', () => {
    const text = readFileSync(
      new URL('../../../config/worker.env.example', import.meta.url),
      'utf8',
    );
    const env = parseEnvFile(text);
    expect(() => loadWorkerConfig(env)).toThrow(/placeholder password/);
    const c = loadWorkerConfig({
      ...env,
      DATABASE_URL: (env.DATABASE_URL ?? '').replace('change-me', 'real-secret'),
    });
    expect(c.tickSeconds).toBe(900);
    // The same folder as the API: the compose volume "files" (Fable review DC-7).
    expect(c.attachmentGc?.objectStorage).toEqual({
      driver: 'filesystem',
      path: '/var/lib/balance/files',
    });
    expect(c.healthFile).not.toBeNull();
  });
});

describe('rate settings', () => {
  it('has defaults: on, Frankfurter v2, ECB only, 90 days, 16:30 UTC', () => {
    const c = loadWorkerConfig(good);
    expect(c.ratesEnabled).toBe(true);
    expect(c.ratesProviderUrl).toBe('https://api.frankfurter.dev/v2');
    expect(c.ratesReferenceProvider).toBe('ECB');
    expect(c.ratesFallback).toBe('none');
    expect(c.ratesBackfillDays).toBe(90);
    expect(c.ratesPublishAt).toEqual({ hour: 16, minute: 30 });
  });

  it('reads and checks the settings', () => {
    const c = loadWorkerConfig({
      ...good,
      RATES_ENABLED: 'false',
      RATES_BACKFILL_DAYS: '30',
      RATES_PUBLISH_UTC: '09:05',
    });
    expect(c.ratesEnabled).toBe(false);
    expect(c.ratesBackfillDays).toBe(30);
    expect(c.ratesPublishAt).toEqual({ hour: 9, minute: 5 });
    for (const bad of [
      { RATES_ENABLED: 'maybe' },
      { RATES_PROVIDER_URL: 'http://rates.example/v2' },
      { RATES_PROVIDER_URL: 'https://user:pw@rates.example/v2' },
      { RATES_PROVIDER_URL: 'https://rates.example/v2?key=1' },
      // The old API version: the adapter speaks v2 only.
      { RATES_PROVIDER_URL: 'https://api.frankfurter.dev/v1' },
      { RATES_PROVIDER_URL: 'https://api.frankfurter.dev/v1/' },
      { RATES_REFERENCE_PROVIDER: 'EC B' },
      { RATES_REFERENCE_PROVIDER: '../ecb' },
      { RATES_FALLBACK: 'all' },
      { RATES_BACKFILL_DAYS: '0' },
      { RATES_BACKFILL_DAYS: '400' },
      { RATES_PUBLISH_UTC: '25:00' },
      { RATES_PUBLISH_UTC: '1630' },
    ]) {
      expect(() => loadWorkerConfig({ ...good, ...bad })).toThrow(WorkerConfigError);
    }
  });

  it('reads the reference provider and the fallback', () => {
    const c = loadWorkerConfig({
      ...good,
      RATES_REFERENCE_PROVIDER: 'NBP.B',
      RATES_FALLBACK: 'Blend',
    });
    expect(c.ratesReferenceProvider).toBe('NBP.B');
    expect(c.ratesFallback).toBe('blend');
  });

  it('http is accepted in development only', () => {
    const env = { ...good, RATES_PROVIDER_URL: 'http://localhost:9000/v2' };
    expect(() => loadWorkerConfig(env)).toThrow(WorkerConfigError);
    expect(loadWorkerConfig({ ...env, WORKER_ENV: 'development' }).ratesProviderUrl).toBe(
      'http://localhost:9000/v2',
    );
  });
});

describe('attachment clean up settings', () => {
  const s3 = {
    DATABASE_URL: 'postgres://u:p@localhost:5432/db',
    OBJECT_STORAGE_ENDPOINT: 'http://minio:9000',
    OBJECT_STORAGE_ACCESS_KEY: 'balance',
    OBJECT_STORAGE_SECRET_KEY: 'real-secret-key',
  };

  it('has defaults: 24 hours, 100 files a call, 20 calls a tick', () => {
    const c = loadWorkerConfig(s3);
    expect(c.attachmentGc).toEqual({
      objectStorage: {
        driver: 's3',
        endpoint: 'http://minio:9000',
        bucket: 'balance-attachments',
        region: 'us-east-1',
        accessKey: 'balance',
        secretKey: 'real-secret-key',
      },
      graceSeconds: 86_400,
      batchSize: 100,
      maxBatches: 20,
    });
  });

  it('reads the API keys of the object storage and its own limits', () => {
    const c = loadWorkerConfig({
      ...good,
      ATTACHMENT_GC_GRACE_SECONDS: '7200',
      ATTACHMENT_GC_BATCH_SIZE: '5',
      ATTACHMENT_GC_MAX_BATCHES: '3',
    });
    expect(c.attachmentGc).toEqual({
      objectStorage: { driver: 'filesystem', path: '/var/lib/balance/files' },
      graceSeconds: 7200,
      batchSize: 5,
      maxBatches: 3,
    });
    for (const bad of [
      { ATTACHMENT_GC_GRACE_SECONDS: '60' },
      { ATTACHMENT_GC_GRACE_SECONDS: '99999999' },
      { ATTACHMENT_GC_BATCH_SIZE: '0' },
      { ATTACHMENT_GC_BATCH_SIZE: '1001' },
      { ATTACHMENT_GC_MAX_BATCHES: '0' },
      { ATTACHMENT_GC_ENABLED: 'yes' },
      { OBJECT_STORAGE_DRIVER: 'ftp' },
    ]) {
      expect(() => loadWorkerConfig({ ...good, ...bad })).toThrow(WorkerConfigError);
    }
  });

  it('refuses the placeholder secret and the memory driver outside development', () => {
    const env = { ...s3, OBJECT_STORAGE_SECRET_KEY: 'change-me-min-8-chars' };
    let message = '';
    try {
      loadWorkerConfig(env);
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toMatch(/OBJECT_STORAGE_SECRET_KEY still holds a placeholder/);
    expect(message).toMatch(/WORKER_ENV=development/);
    expect(message).not.toMatch(/API_ENV|change-me-min/);
    expect(loadWorkerConfig({ ...env, WORKER_ENV: 'development' }).attachmentGc).not.toBeNull();
    expect(() => loadWorkerConfig({ ...good, OBJECT_STORAGE_DRIVER: 'memory' })).toThrow(
      /memory loses every file/,
    );
    expect(
      loadWorkerConfig({ ...good, OBJECT_STORAGE_DRIVER: 'memory', WORKER_ENV: 'development' })
        .attachmentGc?.objectStorage,
    ).toEqual({ driver: 'memory' });
  });

  it('needs no storage settings when the clean up and the retention job are off', () => {
    const c = loadWorkerConfig({
      DATABASE_URL: 'postgres://u:p@localhost:5432/db',
      ATTACHMENT_GC_ENABLED: 'false',
      GROUP_RETENTION_ENABLED: 'false',
    });
    expect(c.attachmentGc).toBeNull();
    expect(c.retention).toBeNull();
  });

  it('runs the retention job by default, which needs the storage settings too (O3)', () => {
    expect(() =>
      loadWorkerConfig({
        DATABASE_URL: 'postgres://u:p@localhost:5432/db',
        ATTACHMENT_GC_ENABLED: 'false',
      }),
    ).toThrow(WorkerConfigError);
    const c = loadWorkerConfig({ ...good, ATTACHMENT_GC_ENABLED: 'false' });
    expect(c.attachmentGc).toBeNull();
    expect(c.retention).toEqual({
      objectStorage: { driver: 'filesystem', path: '/var/lib/balance/files' },
    });
    expect(loadWorkerConfig({ ...good, GROUP_RETENTION_ENABLED: 'false' }).retention).toBeNull();
    expect(() => loadWorkerConfig({ ...good, GROUP_RETENTION_ENABLED: 'yes' })).toThrow(
      WorkerConfigError,
    );
  });

  it('reads DEMO_GROUP like the API: off by default, on or off only (D36)', () => {
    expect(loadWorkerConfig(good).demoGroup).toBe(false);
    expect(loadWorkerConfig({ ...good, DEMO_GROUP: 'on' }).demoGroup).toBe(true);
    expect(loadWorkerConfig({ ...good, DEMO_GROUP: 'OFF' }).demoGroup).toBe(false);
    expect(() => loadWorkerConfig({ ...good, DEMO_GROUP: 'true' })).toThrow(
      'DEMO_GROUP must be one of: off, on',
    );
  });
});
