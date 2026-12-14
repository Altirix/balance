import { createFilesystemStorage } from './filesystem';
import { createMemoryStorage } from './memory';
import { createS3Storage, type S3Storage } from './s3';
import type { ObjectStorage } from './types';

const STORAGE_DRIVERS = ['s3', 'filesystem', 'memory'] as const;

/** Default bucket and region. MinIO ignores the region but SigV4 needs one value. */
const DEFAULT_STORAGE_BUCKET = 'balance-attachments';
const DEFAULT_STORAGE_REGION = 'us-east-1';

/** Prefix of every placeholder secret in config/*.env.example. Same value as in `config.ts`. */
const PLACEHOLDER_PREFIX = 'change-me';

/** Validated object storage settings. The secret key never leaves this object and is not logged. */
export type ObjectStorageConfig =
  | {
      driver: 's3';
      endpoint: string;
      bucket: string;
      region: string;
      accessKey: string;
      secretKey: string;
    }
  | { driver: 'filesystem'; path: string }
  | { driver: 'memory' };

type Get = (key: string) => string | undefined;

function validUrl(raw: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(raw).protocol);
  } catch {
    return false;
  }
}

/**
 * The settings of the S3 driver: the variable, a default (else it is required), and a check with
 * the problem it names. `development` is true only for `API_ENV=development`.
 */
const S3_SETTINGS: readonly {
  field: 'endpoint' | 'accessKey' | 'secretKey' | 'bucket' | 'region';
  name: string;
  fallback?: string;
  check?: (value: string, development: boolean) => boolean;
  problem?: string;
}[] = [
  {
    field: 'endpoint',
    name: 'OBJECT_STORAGE_ENDPOINT',
    check: validUrl,
    problem: 'must be an http:// or https:// URL',
  },
  { field: 'accessKey', name: 'OBJECT_STORAGE_ACCESS_KEY' },
  {
    field: 'secretKey',
    name: 'OBJECT_STORAGE_SECRET_KEY',
    check: (value, development) =>
      development || !value.toLowerCase().startsWith(PLACEHOLDER_PREFIX),
    problem:
      'still holds a placeholder password from the example file. ' +
      'Set the real one (the MinIO root or service account password), or set API_ENV=development for local work',
  },
  {
    field: 'bucket',
    name: 'OBJECT_STORAGE_BUCKET',
    fallback: DEFAULT_STORAGE_BUCKET,
    check: (value) => /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(value),
    problem: 'must be a bucket name of 3 to 63 lower-case letters, digits, dots, or hyphens',
  },
  {
    field: 'region',
    name: 'OBJECT_STORAGE_REGION',
    fallback: DEFAULT_STORAGE_REGION,
    check: (value) => /^[a-z0-9-]{1,32}$/.test(value),
    problem: 'must be 1 to 32 lower-case letters, digits, or hyphens',
  },
];

/**
 * Reads the object storage settings. Pushes a problem into `issues` for each bad setting; the
 * text names the setting and never its value. Only in development (`API_ENV=development`) are the
 * placeholder secret and the memory driver accepted.
 */
export function parseObjectStorageConfig(
  get: Get,
  development: boolean,
  issues: string[],
): ObjectStorageConfig {
  const raw = (get('OBJECT_STORAGE_DRIVER') ?? 's3').toLowerCase();
  const driver = STORAGE_DRIVERS.find((d) => d === raw);
  if (driver === undefined) {
    issues.push(`OBJECT_STORAGE_DRIVER must be one of: ${STORAGE_DRIVERS.join(', ')}`);
    return { driver: 'memory' };
  }
  if (driver === 'memory') {
    if (!development) {
      issues.push(
        'OBJECT_STORAGE_DRIVER=memory loses every file at restart. Use it only with API_ENV=development',
      );
    }
    return { driver };
  }
  if (driver === 'filesystem') {
    const path = get('OBJECT_STORAGE_PATH');
    if (path === undefined)
      issues.push('OBJECT_STORAGE_PATH is required for the filesystem driver');
    return { driver, path: path ?? '' };
  }
  const config = { driver, endpoint: '', accessKey: '', secretKey: '', bucket: '', region: '' };
  for (const { field, name, fallback, check, problem } of S3_SETTINGS) {
    const value = get(name) ?? fallback;
    if (value === undefined) issues.push(`${name} is required`);
    else if (check !== undefined && !check(value, development)) issues.push(`${name} ${problem}`);
    config[field] = value ?? '';
  }
  return config;
}

/**
 * Builds the storage of a config. For S3 it also makes the bucket when it is missing, so a fresh
 * MinIO needs no manual step. Throws `StorageError` when the store cannot be reached.
 */
export async function createObjectStorage(config: ObjectStorageConfig): Promise<ObjectStorage> {
  switch (config.driver) {
    case 'memory':
      return createMemoryStorage();
    case 'filesystem':
      return createFilesystemStorage(config.path);
    case 's3': {
      const s3: S3Storage = createS3Storage(config);
      await s3.ensureBucket();
      return s3;
    }
  }
}
