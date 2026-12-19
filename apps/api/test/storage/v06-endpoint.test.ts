import { describe, expect, it } from 'vitest';
import { parseObjectStorageConfig } from '../../src/storage/config';

const env: Record<string, string> = {
  OBJECT_STORAGE_ACCESS_KEY: 'balance',
  OBJECT_STORAGE_SECRET_KEY: 'a-real-secret-key',
};

function endpointIssues(endpoint: string): string[] {
  const issues: string[] = [];
  const all: Record<string, string> = { ...env, OBJECT_STORAGE_ENDPOINT: endpoint };
  parseObjectStorageConfig((key) => all[key], false, issues);
  return issues;
}

describe('OBJECT_STORAGE_ENDPOINT (v0.6)', () => {
  it.each([
    ['a user and password', 'http://balance:secret-pass@minio:9000'],
    ['a query', 'http://minio:9000/?x-id=1'],
    ['a fragment', 'http://minio:9000/#bucket'],
  ])('refuses an address with %s, without printing the address', (_what, endpoint) => {
    const issues = endpointIssues(endpoint);

    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('OBJECT_STORAGE_ENDPOINT');
    expect(issues.join(' ')).not.toContain('secret-pass');
  });

  it.each(['http://minio:9000', 'https://s3.example.org/', 'http://gateway.local/s3'])(
    'accepts the plain address %s',
    (endpoint) => {
      expect(endpointIssues(endpoint)).toEqual([]);
    },
  );
});
