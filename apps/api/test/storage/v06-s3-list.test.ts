import { describe, expect, it } from 'vitest';
import { createS3Storage } from '../../src/storage/s3';
import { StorageError } from '../../src/storage/types';

const G = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const A1 = '0190a1b2-c3d4-7e5f-8a6b-111111111111';

/** A store whose list pages never end: every page is truncated and names `token` as the next. */
function endlessStore(page: (call: number) => { keys: string[]; token: string }) {
  let lists = 0;
  const fetchStub = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (init?.method === 'GET' && url.searchParams.get('list-type') === '2') {
      lists += 1;
      if (lists > 50) throw new Error('the adapter kept listing');
      const { keys, token } = page(lists);
      const body =
        `<ListBucketResult><IsTruncated>true</IsTruncated>` +
        keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('') +
        `<NextContinuationToken>${token}</NextContinuationToken></ListBucketResult>`;
      return new Response(body, { status: 200 });
    }
    return new Response(null, { status: 204 });
  }) as typeof globalThis.fetch;
  const s3 = createS3Storage({
    endpoint: 'http://store.invalid',
    bucket: 'balance-attachments',
    region: 'us-east-1',
    accessKey: 'balance',
    secretKey: 'test-secret-key-1234',
    fetch: fetchStub,
  });
  return { s3, lists: () => lists };
}

describe('S3 list pages (v0.6)', () => {
  it('stops with a StorageError when the store repeats its continuation token', async () => {
    const { s3, lists } = endlessStore(() => ({ keys: [`${G}/${A1}`], token: 'same' }));

    await expect(s3.deleteByPrefix(`${G}/`)).rejects.toBeInstanceOf(StorageError);
    expect(lists()).toBe(2);
  });

  it('stops with a StorageError when a truncated page holds no key', async () => {
    const { s3, lists } = endlessStore((call) => ({ keys: [], token: `t${call}` }));

    await expect(s3.deleteByPrefix(`${G}/`)).rejects.toBeInstanceOf(StorageError);
    expect(lists()).toBe(1);
  });
});
