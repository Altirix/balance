import { assertSafeKey, assertSafePrefix } from './keys';
import type { ObjectInfo, ObjectStorage, StoredObject } from './types';

/** In-memory storage for tests, and for a development run with no disk. Lost on restart. */
export interface MemoryStorage extends ObjectStorage {
  /** Keys held now, sorted. */
  keys(): string[];
}

/** Makes an empty in-memory storage. */
export function createMemoryStorage(): MemoryStorage {
  const objects = new Map<string, { data: Uint8Array; contentType: string }>();
  return {
    async put(key, body, contentType) {
      assertSafeKey(key);
      objects.set(key, { data: Uint8Array.from(body), contentType });
    },
    async get(key): Promise<StoredObject | null> {
      assertSafeKey(key);
      const o = objects.get(key);
      if (o === undefined) return null;
      const data = o.data;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Uint8Array.from(data));
          controller.close();
        },
      });
      return { body, bytes: data.length, contentType: o.contentType };
    },
    async head(key): Promise<ObjectInfo | null> {
      assertSafeKey(key);
      const o = objects.get(key);
      return o === undefined ? null : { bytes: o.data.length, contentType: o.contentType };
    },
    async delete(key) {
      assertSafeKey(key);
      objects.delete(key);
    },
    async deleteByPrefix(prefix) {
      assertSafePrefix(prefix);
      let n = 0;
      for (const key of [...objects.keys()]) {
        if (key.startsWith(prefix)) {
          objects.delete(key);
          n += 1;
        }
      }
      return n;
    },
    keys: () => [...objects.keys()].sort(),
  };
}
