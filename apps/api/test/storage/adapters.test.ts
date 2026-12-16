import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFilesystemStorage } from '../../src/storage/filesystem';
import { assertSafeKey, assertSafePrefix, groupPrefix, objectKey } from '../../src/storage/keys';
import { createMemoryStorage } from '../../src/storage/memory';
import { StorageError, type ObjectStorage } from '../../src/storage/types';

const G1 = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b';
const G2 = '0190a1b2-c3d4-7e5f-8a6b-aaaaaaaaaaaa';
const A1 = '0190a1b2-c3d4-7e5f-8a6b-111111111111';
const A2 = '0190a1b2-c3d4-7e5f-8a6b-222222222222';

describe('object keys', () => {
  it('builds keys only from two UUIDs', () => {
    expect(objectKey(G1, A1)).toBe(`${G1}/${A1}`);
    expect(groupPrefix(G1)).toBe(`${G1}/`);
    expect(() => objectKey('../x', A1)).toThrow(StorageError);
    expect(() => objectKey(G1, 'a/b')).toThrow(StorageError);
    expect(() => objectKey(G1.toUpperCase(), A1)).toThrow(StorageError);
    expect(() => groupPrefix('')).toThrow(StorageError);
  });

  it('refuses paths that could leave the store', () => {
    for (const bad of [
      '',
      '.',
      '..',
      '../a',
      'a/..',
      'a/./b',
      '/a',
      'a//b',
      'a b',
      'a\0b',
      'a\\b',
      'a%2e%2e/b',
      'a/b/c/d/e',
    ]) {
      expect(() => assertSafeKey(bad), bad).toThrow(StorageError);
    }
    for (const bad of ['', '/', 'a', '../', 'a//', './/']) {
      expect(() => assertSafePrefix(bad), bad).toThrow(StorageError);
    }
    expect(() => assertSafeKey(`${G1}/${A1}`)).not.toThrow();
    expect(() => assertSafePrefix(`${G1}/`)).not.toThrow();
  });
});

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'balance-storage-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const adapters: Array<[string, () => ObjectStorage]> = [
  ['memory', () => createMemoryStorage()],
  ['filesystem', () => createFilesystemStorage(dir)],
];

describe.each(adapters)('%s adapter', (_name, make) => {
  it('puts, heads, streams and deletes an object', async () => {
    const s = make();
    const bytes = new Uint8Array([1, 2, 3, 4, 5]);
    await s.put(objectKey(G1, A1), bytes, 'image/jpeg');
    expect(await s.head(objectKey(G1, A1))).toEqual({ bytes: 5, contentType: 'image/jpeg' });
    const got = await s.get(objectKey(G1, A1));
    expect(got?.contentType).toBe('image/jpeg');
    expect(new Uint8Array(await new Response(got!.body).arrayBuffer())).toEqual(bytes);
    await s.delete(objectKey(G1, A1));
    expect(await s.get(objectKey(G1, A1))).toBeNull();
    expect(await s.head(objectKey(G1, A1))).toBeNull();
    await s.delete(objectKey(G1, A1));
  });

  it('replaces an object that is put again', async () => {
    const s = make();
    await s.put(objectKey(G1, A1), new Uint8Array([1]), 'image/webp');
    await s.put(objectKey(G1, A1), new Uint8Array([9, 9]), 'image/jpeg');
    expect(await s.head(objectKey(G1, A1))).toEqual({ bytes: 2, contentType: 'image/jpeg' });
  });

  it('deletes by prefix and leaves other groups alone', async () => {
    const s = make();
    await s.put(objectKey(G1, A1), new Uint8Array([1]), 'image/webp');
    await s.put(objectKey(G1, A2), new Uint8Array([1]), 'image/webp');
    await s.put(objectKey(G2, A1), new Uint8Array([1]), 'image/webp');
    expect(await s.deleteByPrefix(groupPrefix(G1))).toBe(2);
    expect(await s.head(objectKey(G1, A1))).toBeNull();
    expect(await s.head(objectKey(G2, A1))).not.toBeNull();
    expect(await s.deleteByPrefix(groupPrefix(G1))).toBe(0);
  });

  it('refuses unsafe keys', async () => {
    const s = make();
    await expect(s.put('../escape', new Uint8Array(1), 'image/webp')).rejects.toBeInstanceOf(
      StorageError,
    );
    await expect(s.get('a/../b')).rejects.toBeInstanceOf(StorageError);
    await expect(s.deleteByPrefix('')).rejects.toBeInstanceOf(StorageError);
  });
});

describe('filesystem adapter', () => {
  it('leaves no temporary file and keeps files under the root', async () => {
    const s = createFilesystemStorage(dir);
    await s.put(objectKey(G1, A1), new Uint8Array([1, 2]), 'image/webp');
    expect((await readdir(join(dir, G1))).sort()).toEqual([A1, `${A1}.type`]);
    await expect(s.put(`${G1}/..`, new Uint8Array(1), 'image/webp')).rejects.toBeInstanceOf(
      StorageError,
    );
    expect(await readdir(dir)).toEqual([G1]);
  });
});
