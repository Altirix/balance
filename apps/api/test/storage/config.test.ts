import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config';
import { createObjectStorage } from '../../src/storage/config';

const base = {
  API_PORT: '8787',
  DATABASE_URL: 'postgres://u:real-db-pass@localhost:5432/db',
  OBJECT_STORAGE_ENDPOINT: 'http://minio:9000',
  OBJECT_STORAGE_ACCESS_KEY: 'balance',
  OBJECT_STORAGE_SECRET_KEY: 'a-real-secret-key',
};

function issues(env: Record<string, string>): string[] {
  try {
    loadConfig({ ...base, ...env });
  } catch (err) {
    if (err instanceof ConfigError) return err.issues;
    throw err;
  }
  return [];
}

describe('object storage config', () => {
  it('reads the S3 settings with defaults', () => {
    expect(loadConfig(base).objectStorage).toEqual({
      driver: 's3',
      endpoint: 'http://minio:9000',
      bucket: 'balance-attachments',
      region: 'us-east-1',
      accessKey: 'balance',
      secretKey: 'a-real-secret-key',
    });
  });

  it('requires endpoint and both keys for S3', () => {
    const got = issues({
      OBJECT_STORAGE_ENDPOINT: '',
      OBJECT_STORAGE_ACCESS_KEY: '',
      OBJECT_STORAGE_SECRET_KEY: '',
    });
    expect(got).toHaveLength(3);
  });

  it('refuses a placeholder secret outside development, without printing it', () => {
    const got = issues({ OBJECT_STORAGE_SECRET_KEY: 'change-me-min-8-chars' });
    expect(got).toHaveLength(1);
    expect(got[0]).toContain('OBJECT_STORAGE_SECRET_KEY');
    expect(got.join(' ')).not.toContain('change-me-min-8-chars');
    // Development accepts it.
    expect(
      issues({ OBJECT_STORAGE_SECRET_KEY: 'change-me-min-8-chars', API_ENV: 'development' }),
    ).toEqual([]);
  });

  it('refuses a bad bucket, region, endpoint and driver', () => {
    expect(issues({ OBJECT_STORAGE_BUCKET: 'Bad Bucket' })).toHaveLength(1);
    expect(issues({ OBJECT_STORAGE_REGION: 'US EAST' })).toHaveLength(1);
    expect(issues({ OBJECT_STORAGE_ENDPOINT: 'ftp://x' })).toHaveLength(1);
    expect(issues({ OBJECT_STORAGE_DRIVER: 'gcs' })).toHaveLength(1);
  });

  it('accepts the filesystem driver with a path, and needs no S3 settings', () => {
    const env = {
      OBJECT_STORAGE_DRIVER: 'filesystem',
      OBJECT_STORAGE_PATH: '/var/lib/balance/files',
    };
    expect(
      loadConfig({ API_PORT: '8787', DATABASE_URL: base.DATABASE_URL, ...env }).objectStorage,
    ).toEqual({
      driver: 'filesystem',
      path: '/var/lib/balance/files',
    });
    expect(issues({ OBJECT_STORAGE_DRIVER: 'filesystem' })).toEqual([
      'OBJECT_STORAGE_PATH is required for the filesystem driver',
    ]);
  });

  it('allows the memory driver only in development', () => {
    expect(issues({ OBJECT_STORAGE_DRIVER: 'memory' })).toHaveLength(1);
    expect(issues({ OBJECT_STORAGE_DRIVER: 'memory', API_ENV: 'development' })).toEqual([]);
  });

  it('builds a memory storage', async () => {
    const s = await createObjectStorage({ driver: 'memory' });
    expect(await s.head('a/b')).toBeNull();
  });
});
