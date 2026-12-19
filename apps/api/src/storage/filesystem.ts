import { isRecord } from '@balance/core';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { assertSafeKey, assertSafePrefix } from './keys';
import { StorageError, type ObjectInfo, type ObjectStorage, type StoredObject } from './types';

/** Suffix of the small file that holds the content type of an object. Keys have no dots. */
const META_SUFFIX = '.type';

function isMissing(err: unknown): boolean {
  return isRecord(err) && err.code === 'ENOENT';
}

/** Wraps a file system failure into the fixed `StorageError`, so no path leaks. */
async function guard<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof StorageError) throw err;
    throw new StorageError('File storage failed');
  }
}

/**
 * Filesystem storage for single-box self-hosting. One file for each object under `root`, and a
 * small `.type` file beside it. A write goes to a temporary name and is renamed, so a reader never
 * sees half a file. Keys are checked first (letters, digits, `_`, `-`, `/`), so no key can leave
 * `root`.
 */
export function createFilesystemStorage(root: string): ObjectStorage {
  const pathOf = (key: string): string => join(root, ...key.split('/'));

  async function head(key: string): Promise<ObjectInfo | null> {
    assertSafeKey(key);
    return guard(async () => {
      try {
        const file = pathOf(key);
        const [info, type] = await Promise.all([stat(file), readFile(file + META_SUFFIX, 'utf8')]);
        return info.isFile() ? { bytes: info.size, contentType: type } : null;
      } catch (err) {
        if (isMissing(err)) return null;
        throw err;
      }
    });
  }

  return {
    async put(key, body, contentType) {
      assertSafeKey(key);
      await guard(async () => {
        const file = pathOf(key);
        await mkdir(dirname(file), { recursive: true });
        const tmp = `${file}-${randomBytes(6).toString('hex')}.tmp`;
        await writeFile(tmp, body);
        await writeFile(file + META_SUFFIX, contentType);
        await rename(tmp, file);
      });
    },
    head,
    async get(key): Promise<StoredObject | null> {
      const info = await head(key);
      if (info === null) return null;
      const stream = createReadStream(pathOf(key));
      // A read error after the open ends the stream with an error; the route aborts the response.
      return { ...info, body: Readable.toWeb(stream) as ReadableStream<Uint8Array> };
    },
    async delete(key) {
      assertSafeKey(key);
      await guard(async () => {
        await rm(pathOf(key), { force: true });
        await rm(pathOf(key) + META_SUFFIX, { force: true });
      });
    },
    async deleteByPrefix(prefix) {
      assertSafePrefix(prefix);
      return guard(async () => {
        const dir = join(root, ...prefix.split('/').filter((s) => s !== ''));
        let names: string[];
        try {
          names = await readdir(dir);
        } catch (err) {
          if (isMissing(err)) return 0;
          throw err;
        }
        await rm(dir, { recursive: true, force: true });
        return names.filter((n) => !n.endsWith(META_SUFFIX) && !n.endsWith('.tmp')).length;
      });
    },
  };
}
